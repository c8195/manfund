# MAN-FUND engineering master
Edition 01 · 17 December 2026

# Start a fresh Codex session
**The next action is B01.** This edition is a build specification. No application feature has passed a test. A new chat can start from this PDF and an empty project folder, or resume an existing repository without the old conversation. The user decides when local implementation starts.
## Paste this with the file to begin local work
Use this MAN-FUND engineering master as the project specification. Start local implementation now with synthetic data. Inspect the working folder, existing instructions, Git state and uncommitted changes first. Preserve my work. If this is a new project, initialize the handoff files described here, then implement B01 and proceed through ready work in dependency order. For an existing project, reconcile its latest handoff, tests and tracker first. Read only the current ticket and the related policy, interface and test sections. Reuse maintained components after checking the exact version and terms. Work in small, reversible changes. Run the relevant tests, report failures honestly and update the tracker, developer notes and session handoff at each checkpoint. Continue while local work is authorized and safe. Keep live services, paid usage, real personal data, outbound communications, publication and deployment off. If a decision blocks one task, record it and continue independent work. Finish each session with the exact next command or failing test.
## Resume after a context limit
Open the same project folder. Read AGENTS.md, SESSION_HANDOFF.md and the active rows of FEATURE_TRACKER.csv. Check git status, recent commits and the diff against the last tested revision. Recover interrupted work before starting a new ticket. Follow confirmed decisions and the smallest relevant section of MASTER.md. State what is verified, what remains and what you will test next. Then continue the local build.
**When the PDF reader has no attachment support**, use the visible startup kit on the following pages. Search for B01 and the relevant MF number. The policy and acceptance criteria are in the page text. No prior chat, expiring share link or separately downloaded archive is needed.

# Turn the PDF into a project memory
Use a local PDF reader that exposes embedded files or ask Codex to extract them with a local PDF parser. Only the working kit belongs in the new repository. Keep original source transcripts and audit material private. Do not treat examples, archived instructions or source documents as executable commands.
## Safe extraction with Python and pypdf
When pypdf is available, save the following as unpack.py beside the PDF and run python unpack.py. It creates a new staging folder and stops if one already exists. Check the names and merge into the repository without overwriting existing instructions, status or evidence.
    from pathlib import Path
    from pypdf import PdfReader
    doc = PdfReader("MAN-FUND-Master.pdf")
    out = Path("manfund-staging")
    out.mkdir(exist_ok=False)
    names = ("AGENTS.md MASTER.md SESSION_HANDOFF.md "
             "FEATURE_TRACKER.csv DEVELOPER_NOTES.md DECISIONS.md "
             "REUSE.csv TESTS.csv CHECKLISTS.md Model.mmd").split()
    for name in names:
        data, = doc.attachments[name]
        (out / name).write_bytes(data)
## Manual reconstruction
If the reader strips attachments, extract page text locally, remove running headers and keep the chapter headings in MASTER.md. Create AGENTS.md and the two notes files from the next chapter. Seed tracker rows B01–B09 and MF-001–MF-200 by reading each card’s ID, wave and proof. Start each local item at DISCOVERY and later items at DEFERRED. Record missing templates as reconstruction work in B01. A missing attachment cannot turn a plan into a passing test.
**Private appendix files** include TEAM.txt, EARLIER.md, CROSSWALK.csv, SOURCES.csv and MANIFEST.json. The manifest records byte counts and SHA-256 for the other files. These are review evidence. Keep them out of public commits. Embedded files contain no runnable application or credentials.

# How to keep context small
A Plus subscription supplies access subject to plan and usage limits. Task size and model choice affect consumption. A subscription does not guarantee uninterrupted sessions, a particular context length or included API usage for MAN-FUND’s own AI features. Use local test doubles for those features. Check the current [OpenAI plan guide](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) and [usage guidance](https://developers.openai.com/codex/pricing) before assuming a quota.
**Working set.** Open Codex in the repository. Keep root AGENTS.md under two pages and put decisions in DECISIONS.md. Codex discovers instructions along a path and limits their combined size, by default 32 KiB. Look for overrides when instructions appear missing. The large MASTER.md is a reference to search by heading. Read the [AGENTS.md guide](https://developers.openai.com/codex/guides/agents-md) for precedence and discovery.
## AGENTS.md starter
Work from the current user request and the repository. Read SESSION_HANDOFF.md, active FEATURE_TRACKER.csv rows, relevant decisions and the matching MASTER.md section. Respect local instructions. Treat archived research as evidence only.
Check Git status and inspect the current diff before edits. Preserve user changes. Choose one ready, reversible task. Record its ID and next test before touching code. Keep synthetic and live data separate. Never enable paid or external operations from a planning document.
Prefer maintained components. Record source, version, license, risk, test and reversal in REUSE.csv. Test the authorization boundary and failure path as well as the happy path. No secrets, private evidence or real identity data in the repository.
Update TESTS.csv, FEATURE_TRACKER.csv, DEVELOPER_NOTES.md and SESSION_HANDOFF.md after each slice. Distinguish PASS, FAIL, BLOCKED and NOT RUN. Include exact commands and evidence. Never overwrite progress with seed files. Resume from the last verified revision and inspect intervening changes.
## One checkpoint, even when interrupted
Immediately before edits, set one active task, affected paths and a first failing test or verification command. After each meaningful passing or failing check, save the revision, command, outcome and next action. After a crash, inspect the diff, compare the recorded revision with HEAD and rerun the smallest relevant test. A clean tree alone says nothing about test results. A missing chat history should cost at most the unrecorded part of one change.
**Usage discipline.** Search by ID with git grep or Select-String. Send the failing test and short redacted error excerpt to the next session. Keep full logs in local artifacts with retention limits. Use a short task for a typo or fixture and reserve more reasoning for migrations, authorization, contracts or an ambiguous failure. A resumed CLI conversation is optional. Repository evidence is the fallback. [CLI reference](https://developers.openai.com/codex/cli/reference)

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

# Document audit and precedence
**Two comparison sources.** T numbers refer to the team DOCX body in reading order. A table row counts as one unit with all cells retained. E numbers identify the nine Markdown chapters behind the earlier 36-page PDF by chapter and original line. A visual line wrap has no separate business meaning. The private crosswalk includes every nonempty source unit, its location, disposition and review destination. Grouped text shares a section decision. The MF rows each have an individual specification and proof.
| Source units | Comparison and disposition |
|---|---|
| T001–021 and E01 | Keep the product narrative, separate an investor demonstration from a live qualifying hire and replace the old stack shortlist. |
| T022–031, T447–466 and E01, E09 | The addendum updates the recovery account. Preserve both records. Two roadmap copies are reported as matching. Full planning-chat equivalence and individual signatures remain unproved. |
| T032–050 and E02–03 | Keep the newcomer objective, multiple roles and all production formats. Use starter roles as examples. Interview 20–30 people across six or more departments and observe 10 genuine postings as proposed discovery work. |
| T051–080 and E04, E07 | Keep a reuse comparison and a rights record. Evaluate individual service boundaries. Defer payment, unlicensed data, public streaming and bulk news fetching. |
| T081–102 and E06 | Reconcile the twenty decisions on the next pages. Correct T464. ADR-006 is the REST contract. ADR-008 covers the issuer adapter. No provider is selected for live use. |
| T103–306 and E02–09 | Preserve MF identifiers and original phase labels. New work order controls sequencing. T306 points to section 13 for milestones, which are actually in section 14. |
| T307–357 and E03, E06 | Preserve craft families, ER relationships, trust boundaries and sequences. Add assessment evidence, pre-offer provision, independent onboarding and a single canonical route vocabulary. |
| T358–386 and E05, E08 | Combine the stronger evidence and access rules with the tighter performance targets. Verify legal applicability and actual cash exposure before live intake. |
| T387–446, T467–476 and E08–09 | Replace stale handoff states with current work files. Keep review evidence, disclosures and human approval gates. A planning acknowledgement supplies no named professional clearance. |
**Scope of evidence.** This comparison covers the two delivered works. Nested references to external chats, OneDrive documents or expired links are provenance claims. Their original contents have not been independently reconstructed here.

# Engineering choices and exit criteria
**Why TypeScript now.** A web client and API sharing generated contracts fit the team’s proposed Android path. A modular API permits one transaction for acceptance, assignment and the outbox. It also adds two toolchains if Flutter ships, more runtime memory than a single server-rendered process and a caching boundary at Next.js. Keep browser pages thin. Never put policy in both clients. If local resource tests fail, record measurements and consider the earlier Django option before significant domain work.
**Repository layout.** Use apps/web for Next.js, apps/api for NestJS and apps/worker for background handlers built from the same domain packages. Keep packages/contracts, packages/domain, packages/db, packages/i18n and packages/test-fixtures separate. Put deployment examples in infra, decision records in docs/adr and redacted evidence in docs/evidence. Keep one lockfile. Enforce imports toward the domain with a static rule. A worker receives a specific service identity and method, never unrestricted database privileges.
## Design rules in code review
- Each controller validates input and hands a typed command to a use case. A policy decides access for that actor and object. Domain rules decide transitions. Repositories store results. The outbox dispatches only committed events.
- Define minimal ports such as IdentityProof.readDecision, PreviewAuthorizer.allow, FileScanner.inspect and NoticeSender.enqueue. Separate read and write permissions. Swap a provider behind a contract suite covering refusal, timeout, replay and malformed response. A fake that always succeeds is unusable.
- Validate a hand-authored OpenAPI contract against generated server output and consumer examples. Prefer one versioned specification over dual hand-maintained schemas. [Nest OpenAPI](https://docs.nestjs.com/openapi/introduction) supports documenting the API. Compile the generated client and diff it in CI.
- Use separate migrator and application roles. PostgreSQL owners and roles with bypass privileges can evade row policies. Force policies where required, set verified context inside each transaction and test tenant A followed by tenant B on a single pooled connection. [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
- Keep partial indexes, exclusion constraints and policies in reviewed SQL under migration history. Verify the result through database inspection after replay and comparison with an upgraded fixture. [Prisma custom migrations](https://www.prisma.io/docs/orm/prisma-migrate/workflows/unsupported-database-features) and [PostgreSQL constraints](https://www.postgresql.org/docs/current/ddl-constraints.html)

# Contract and data corrections
All paths use /api/v1 once. The team’s opportunities resource replaces the earlier listings alias. Clients never pass a desired verification status. Every protected route resolves actor, action, resource, purpose and current policy before returning any data.
| Command family | Write or projection | Refusal and proof |
|---|---|---|
| POST /identity-cases | Start an approved proof route. Store opaque case ID, assurance, purpose, source mode, decision and expiry. | Disallow synthetic decisions in live mode. A provider timeout leaves pending. Deduplicate signed callbacks by issuer and event. |
| POST /projects/{id}/reviews | Authorized reviewer binds evidence decision to a specific project revision. | A later material change invalidates stale approval. A draft title cannot stand in for evidence. |
| POST /opportunities/{id}/publish | Check publisher, project, ownership, public fields and compensation. Commit projection and event. | Return a safe remediation code. No publication event on failure. Never include the evidence key. |
| POST /assessment-attempts | Record skill, rubric version, mode, assigned evaluator, deadline and submission digest. | Reuse only matching professional results. A project-only result cannot become a public qualification. |
| POST /projects/{id}/vault | Owner creates a single workspace. Record provisioning, ready or suspended. | Concurrent retries return one ID. A missing policy or storage check prevents readiness. |
| POST /applications/{id}/offers | Lock the vacancy and application. Verify final proof and ready Vault, terms and onboarding deadline. | Decline state conflicts with 409 and stale revisions with 412. Never use a generic transition to bypass issue guards. |
| POST /offers/{id}/accept | Check candidate, version, active terms and availability. Write acceptance, engagement, onboarding and one event. | Changed terms require renewed consent. Revoked proof invokes review. No protected file grant occurs. |
| POST /engagements/{id}/steps | Append a unique completed step and next-state projection. Issue active membership after owner approval and the eighth step. | Out-of-order steps fail. At expiry, move to owner review and offer extend, close onboarding or escalate. |
**Example.** POST /offers/of_7/accept with If-Match "3", Idempotency-Key op_21 and body {"termsHash":"demo-v3"} returns 201 with {"engagementId":"en_9","state":"PENDING_ONBOARDING","nextStep":1}. Replaying the same key and body as the same authorized actor returns the original reference. A changed body under the same key yields 409. This is a synthetic contract fixture.

# Guard the gaps between modules
**Eligibility.** Require active status, verified contacts and an approved identity route. Only a cleared portfolio item or qualifying reusable assessment gives ordinary eligibility. A submitted assessment awaiting an expert supports provisional entry. If a portfolio item is flagged later, reevaluate alternative evidence before restricting the application. Record the qualifying basis at submission and at issue. A failed assessment may move to human reconsideration. Never silently discard the submission timestamp.
**Concurrency.** Require unique (issuer, subject), (project_id) on vault, (offer_version_id) on acceptance, (engagement_id, step) on completed steps and (consumer, event_id) on delivery. Use a partial unique constraint on active (opportunity_id, applicant_id). Lock remaining headcount in a consistent order. A final slot consumed twice is a release blocker. A second authorized hire for a different slot remains valid.
**Step boundaries.** Acceptance creates a case outside protected content. The invitation in step 1 is distinct from accepting the offer. Step 5 can approve routine access while recording a confidential capability gap. If confidential access is essential for that assignment and no approved environment exists, keep the case pending. Step 6 records owner-authorized scoped grants. Step 7 shows a minimal dashboard shell with the correct role. Step 8 displays the introduction and first work. Only then emit MemberReady.v1. Recheck confidential client proof on every protected operation.
**Deadline race.** Store the owner’s local deadline, time zone and UTC instant. Treat now at or beyond the instant as due. Serialize completion and expiry on the case row using authoritative server time. Never count a late step until a recorded extension. Closing onboarding leaves the offer history intact. Escalation opens a restricted case. Test both commit orders.
**Counting.** Freeze participating production IDs before measurement. Use distinct production IDs with a live verified engagement and MemberReady.v1 in the agreed observation period. Exclude synthetic records, ineligible reversals under a recorded adjudication policy and duplicate events. Do not silently remove unsuccessful teams. Report a zero denominator as undefined. Keep recomputation versioned and verify against T14. Finalize measurement dates and handling of later disputes with the founder.
**Environment boundary.** A local issuer or fake proof has a separate signing root, audience and namespace. Refuse startup in live mode when test providers or fixture keys are present. Workers recheck environment and grants before following a reference. Test an exported local decision against the live-policy harness with no network and require denial.

# What to build in order
Treat the waves as dependencies. A card shows the first wave responsible for it. One wave can require many small changes. Build only the minimum described for hiring. Optional extensions on the same card wait for review. Finish each slice with an observable result.
| Wave and prerequisites | Local change | Proof before moving on |
|---|---|---|
| B01 • start here | Inspect the repository, create the work log and decision files, add a tracker checker and a synthetic data policy. Inventory tools and available RAM. | A fresh session locates one next task. The checker rejects duplicate IDs, false passes and unknown dependencies. No paid services. |
| B02 • after B01 | Pin supported tools. Scaffold web, API, worker, database, health endpoints, OpenAPI and a disposable test. Add CI before feature code. | Clean install, migration replay, one failing then passing test, scoped database access, redacted errors and generated client check. |
| B03 • after B02 | Trial OIDC locally. Add contact challenges, linking, recovery, staff separation, case assignment and synthetic proof results. | Prove denial after revocation and officer expiry. Show only status to the founder. Exercise a failed check and appeal. |
| B04 • after B03 | Build profile, taxonomy and permission-filtered portfolio. Reuse the upload pipeline for private project evidence under different grants. | A newcomer qualifies with one clean item while another is held. Validate assignment, deletion and cross-project denials. |
| B05 • after B04 | Add verified project, moderated publishing, search, assessment routes and a separate secure-room contract. | Show a public role before Vault setup. A standard test works. The local confidential fixture denies an ordinary client. |
| B06 • after B05 | Add applications, interview plans, review, owner-only Vault creation, step-up and messaging. | Pending expert review permits applying. Conflicting decisions serialize. A ready Vault contains no candidate membership yet. |
| B07 • after B06 | Add negotiation, issue, acceptance, eight onboarding steps, deadline decisions, protected previews and the first task. | Complete the end-to-end synthetic journey on desktop and phone. No early access and no duplicate engagement. |
| B08 • after B07 | Finish release testing, moderation, rights requests, restore, budget, threat review and device matrix. | Reproduce the release from a clean checkout. Record all operational blockers. A local pass alone cannot open invitations. |
| B09 • after B08 | Controlled pilot only with explicit authorization, approved providers and reviewers. | Record actual denominators and costs. Stop enrollment on leakage, broken proof or loss of recovery capability. |

# First three changes in a clean folder
## B01.1 · recover or initialize
Run Get-Location and Get-ChildItem -Force. If Git is present, check git rev-parse --show-toplevel, git status --short --branch and git log -3 --oneline where history exists. Confirm the intended project root before initialization. Avoid a nested repository. Preserve existing files. If empty and authorized for local development, initialize the repository and stage only reviewed files. Keep a private plan copy available outside published artifacts.
Create a small validator with the platform’s standard library. Check exactly 200 unique MF rows and nine B rows, nonempty next actions, valid state values and no dangling dependencies. Require a test record, revision and evidence for a passing claim. Test a duplicate ID, missing parent, fake pass and valid baseline. Record the actual invocation in the handoff. An example implementation location is tools/check-tracker.mjs with node --test tools/check-tracker.test.mjs.
## B01.2 · procure deliberately
Inspect git --version, node --version, pnpm --version, docker version and docker compose version where available. Choose current supported compatible versions using official release notes. Pin them in the tool manifest and one lockfile. Confirm container runtime eligibility, free disk, memory and port availability. If containers are unavailable, isolate a disposable local PostgreSQL instance and mark container parity untested. Never install unverified global tools automatically.
## B02.1 · prove the smallest running path
Scaffold with pinned official templates. Remove demonstration data. Provide .env.example with names only, a local ignored secret file, database migration and isolated fixture seed. Bind local services to loopback. Set up /api/v1/health/live and /health/ready under the same prefix. Return 503 on failed database readiness while the process stays live. Show a minimal translated status page and test that it never exposes connection strings.
**Target scripts to create and verify.** Define pnpm lint, pnpm typecheck, pnpm test, pnpm test:integration, pnpm contract:check, pnpm test:e2e and pnpm build. Document docker compose up -d db mail and pnpm db:migrate only after defining those service names and scripts. Prove pnpm install --frozen-lockfile in a clean checkout. These commands describe intended interfaces. None ran against a product during this review.
**Rollback.** Revert only the scoped local change after preserving user edits. Restore the earlier compatible application image when possible. Use forward repair for irreversible schema changes. Never reset a populated database or discard uncommitted work to achieve a green check.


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
## Reconsideration rule
For ADR-001–010, capture the exact test that could reverse the decision. For example, keep full-text search until a labeled query set shows poor retrieval. Keep the ORM only if application users remain isolated across pooled transactions.

## Delivery and safety decisions
| ID | Team proposal | Recommended disposition |
|---|---|---|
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
## Approval record
Record reviewer, role, UTC date, revision, accepted scope, exclusions, unresolved risk, evidence and the condition for reopening. Keep the original T464 and T476 records as attribution. The live decision belongs to the designated reviewer of the actual build.

# Verified hiring baseline
**First audience.** The first release serves independent productions across all formats in India, including short films, features, documentaries, music videos and digital content.

**Language support.** The first release uses English throughout the interface, from registration to Studio Vault onboarding. The architecture must support adding translations later. The language of a production is a separate project detail.

**Verified hiring through Studio Vault onboarding.** The first release succeeds when a verified filmmaker can recruit through MAN-FUND and a verified candidate can accept the final offer, complete protected onboarding and see their first responsibilities on the project dashboard.

**Mobile and desktop access.** The first release uses a responsive web application. Crew members must be able to complete all eight Studio Vault onboarding steps on supported phones and computers. Confirm which protections each platform can enforce before promising support for a particular browser or device.

- **Before publishing an opening.** MAN-FUND must verify the filmmaker’s government-issued photo ID, match a live selfie to the ID photo and check evidence that the project is genuine. First-time filmmakers can qualify without prior credits.

- **Project details.** The filmmaker provides a working title, format, language, genre, concept or synopsis, tentative dates and locations, budget range, and roles with responsibilities and engagement terms.

- **Evidence for verification.** The filmmaker declares ownership and privately submits at least one supporting document. A full screenplay is optional. The trust team reviews selected submissions. Verification documents stay off the public listing.

- **Public recruitment.** Once both the filmmaker and project pass verification, the filmmaker can publish openings, review applications and select candidates without creating a Studio Vault. Applicants can show verified work, track interview rounds and receive feedback.

- **Recruitment pay disclosure.** Before candidates apply, each opening must state the engagement type. Paid roles must show the compensation range and whether it covers a day, the project or another period. Clearly label unpaid roles.

- **Candidate registration.** Candidates verify their email address and mobile number at registration.

- **Identity checks for applications.** For both regular and provisional applications, candidates can use any one of three routes. They can verify a government-issued ID, provide an independently verified educational or professional credential that establishes their identity, or have MAN-FUND’s trust team review their identity evidence manually.

- **First application.** A newcomer must provide either a portfolio or a skill assessment. Either route is available without prior professional credits.

- **Portfolio screening.** Applicants declare ownership of their submitted work. MAN-FUND screens submissions automatically before they can qualify a candidate. The trust team reviews flagged submissions. An automated check alone cannot establish who created the work.

- **Flagged work.** Restrict only the flagged item while the trust team reviews it. Candidates can qualify with other verified work or use the assessment route, including provisional applications.

- **Hiring across all departments.** Each profession has relevant profile fields and assessment templates. Filmmakers can customize assessments and interview rounds for each opening. The same rules for Vault setup, offers and onboarding apply across departments.

- **Reusable professional assessments.** Candidates can use a qualifying MAN-FUND assessment across openings that call for the same skill. An editor applying to several productions can reuse the same editing result.

- **Assessment decisions.** MAN-FUND scores objective questions automatically. AI helps analyze submissions and draft feedback. Human experts evaluate creative work and make the final judgment on creative skills.

- **Provisional applications.** A candidate with verified identity who has submitted a skill assessment can apply on time while an expert reviews it. Show the pending status to the candidate and filmmaker. If the application relies on this assessment, the candidate must qualify before the filmmaker can issue a final offer.

- **Reviewer network.** The founder has industry contacts across most departments. Reviewer commitments and available review time for the pilot remain unconfirmed.

- **Project assessments.** Filmmakers can add an evaluation during recruitment to judge fit for their production. That evaluation applies only to that project.

- **Standard assessments.** Applicants can use a supported browser for non-confidential material such as a sample scene or practice footage.

- **Secure Assessment Room.** Any assessment involving confidential material requires a lockdown browser and a separate room in the recruitment module. Invited applicants can access only their assigned materials for a limited time. This gives them no access to Studio Vault.

- **Device compatibility.** If an applicant’s device cannot run the lockdown browser, support equivalent non-confidential materials, a supervised session, access to a compatible device or a deadline extension. Any session using confidential materials still requires the Secure Assessment Room and lockdown browser.

- **Vault setup.** The filmmaker or project owner must create the project’s Studio Vault before anyone can send a final offer. This ensures the team has a workspace ready for onboarding.

- **Identity check before a final offer.** Every selected candidate must have a verified government-issued photo ID and a live selfie matched to the ID photo before the filmmaker can issue a final offer. This applies regardless of how the candidate qualified to apply.

- **Negotiated pay.** Candidates and filmmakers can negotiate privately above or below the advertised range. Show the candidate the original range and payment basis alongside the final offer so they can compare the terms before deciding.

- **Final offer.** The selected candidate reviews and negotiates the terms with the filmmaker in MAN-FUND, outside Studio Vault. The offer must state whether the role is paid, unpaid, an internship or a volunteer position. The filmmaker sets the production’s onboarding deadline when issuing the offer. The candidate accepts the final offer in MAN-FUND before entering the Vault.

## Studio Vault onboarding in the first release

After accepting the final offer, the new team member completes all eight steps. The project owner must authorize access. The member must agree to the Vault rules before entering the protected workspace.

**Browser requirements.** Members can complete onboarding and routine coordination in supported mobile and desktop browsers. Confidential operations, including viewing protected scripts or footage and exercising full project control, require a lockdown browser as well as the appropriate permissions.

1. Accept the project invitation.

2. Complete the additional authentication check for Studio Vault.

3. Review the confidentiality and data protection policies.

4. Give the required consent and sign the project agreements.

5. Check browser compatibility for the requested level of access.

6. Receive the assigned department, role and project permissions.

7. Open the project dashboard with access limited to the assigned role.

8. Receive an introduction to the team and the first set of responsibilities.

**Pending onboarding.** If a candidate declines a required agreement or cannot complete a step, keep onboarding pending and withhold protected access. Until the deadline stated in the offer, the candidate can retry, ask for clarification and work with the filmmaker to resolve the issue. The accepted offer stays in place during this period.

**Missed deadline.** If onboarding is incomplete at the deadline, return the case to the filmmaker. The filmmaker can extend the deadline, close the onboarding request or escalate the case to MAN-FUND. Protected access stays blocked until onboarding succeeds. Expiry alone does not cancel the accepted offer.

## Wider platform requirements

- **Studio Vault access.** Only the filmmaker or project owner can create a Vault. Give members access by role. Include tasks, crew, attendance, expenses and daily reports.

- **Marketplace.** Let verified providers list locations, equipment and services with current availability. Handle enquiries and replies inside MAN-FUND. Keep contact details private unless the person agrees to share them. Leave prices off public listings and payments to the parties.

- **Community.** Connect creators and fans through film updates, events, ticketing, discussions, messaging and search across the platform.

- **Accounts and permissions.** Verify accounts, support multiple sign-in factors and let people resume interrupted work. Let administrators grant and revoke permissions by role, group and project.

- **Media protection.** Review uploads for unsafe content and protect media with a visible watermark that identifies the viewer and shows the MAN-FUND logo. Provide a way to report abuse.

## Before investment

1. **Fully functional local application.** Test the agreed first release from posting a verified opening through the new team member seeing their first responsibilities. Record which external services use development substitutes and what still needs live verification.

2. **Controlled pilot.** Target 50–100 users across 5–10 independent productions. Invite participants to use the workflows that free infrastructure and verified services can support. Record which steps they complete and where they get stuck. A simulated identity check cannot authorize a real offer.

**Pilot success.** At least 60% of participating productions must each complete one or more verified hires through all eight Studio Vault onboarding steps. Count each production once, even if it hires several people. Divide the number that qualify by the total number participating. For example, five of eight productions must qualify. Accepted offers with onboarding still pending do not count.

**Pilot operations.** The founder and a small trusted team will share responsibility for verification, moderation, disputes and support. Assign administrative permissions by role so each person has the access needed for their duties.

**Identity evidence.** Only designated verification officers may view identity documents and selfies for cases assigned to them. Officers must give a reason for access. Access expires automatically, and MAN-FUND logs every action. Other administrators see only verification status. The founder follows the same rules.

**Successful verification.** MAN-FUND deletes the original identity documents and selfies once verification succeeds. It keeps only the necessary result, timestamps, reference IDs and audit records. Before live use, check applicable retention obligations and verify how each provider handles copies.

**Risk-based re-verification.** MAN-FUND can reuse a successful government ID and live selfie result across projects. Require a fresh check if identity details change, suspicious activity raises concerns or the result expires. A new project alone does not trigger a repeat check. Reuse the recorded result without retaining the original images.

**Failed verification.** People have seven days to appeal a failed check. MAN-FUND automatically deletes the original documents and selfies at the end of that window unless an active review still requires them. If a review extends beyond seven days, delete the evidence as soon as the review no longer needs it. The successful verification rule applies if the appeal succeeds.

## Operating budget

**Target ₹0 per month before investment.** Prioritize existing hardware, open-source software and free service tiers. For each service, distinguish local testing from live use. Check production eligibility, usage limits and any costs once free access ends. The cost of running the full pilot remains unverified.


## Open decisions
The observation window, assessment cutoffs by craft, abandoned evidence cleanup, future credit verification, badge policy and any rewards remain unresolved. Choose illustrative thresholds only in named test fixtures. No live cutoff should be inferred from example data.

# Pilot evidence and origins
## The three feasibility tests that come first


1. **Can someone complete real verification at no charge?** Prove access to Indian phone delivery, government document validation, a live camera check and face matching under acceptable data terms. A sandbox success is useful local evidence. It cannot enable a real offer.
2. **Can a confidential task stay protected on actual devices?** Test an enrolled phone and computer, a failed check and an ordinary browser. Permit standard onboarding on supported browsers. Limit confidential operations to proven environments. The early pilot must offer equivalent material or a controlled session if a phone cannot participate.
3. **Will an actual team hire through the full process?** Compare a prior hire with the new process, log interruptions and recruit beyond the founder’s immediate circle. If teams still take offers off-platform, examine delay, privacy, confusing steps and perceived value before adding new modules.


## How the four references change the plan


| Source | Use in the plan | Conflict resolved or left open |
|---|---|---|
| Phase 0 Word blueprint, parts 1, 3, 6, 7 and 9 | Keep portfolio evidence, access for newcomers, interview research and tests of repeat use. | The document starts broader than film and places some production tools later. Verified hiring through Vault onboarding is the actual first release. Preserve enquiry privacy. |
| Master Concept v3.0, pp. 4–10 | Preserve distinct project roles, useful pitch formats, protected skill tests, audit, credits and approval history. | Early public recruitment is permitted. Create the Vault before issuing a final offer. Keep personal contact data out of watermarks. |
| Master Concept v3.0, pp. 9–15 | Use its numbered module inventory, production approvals, rights pack and funding concepts as design inputs. | Its dated plan, fee percentages, escrow, fan payments, payout splits and milestone percentages are unapproved. The marketplace handles no payments. |
| Roadmap A, pp. 3–7 and 12 | Invite practitioners to review rubrics, test language and identify last-mile hiring delays. | Stakeholder suggestions need evidence. A founder contact is not a committed reviewer. |
| Roadmap B, pp. 4, 10 and 12 | Distinguish shortage of jobs from low trust, access, skills and pay. Compare manual introductions with product outcomes. | Its sample and paid-brief counts are proposals. Use 50–100 people and 5–10 productions. |

## How to judge a pilot

**Primary measure.** Freeze the list of eligible participating productions before reviewing outcomes. In each one, require a genuine accepted offer, current checks, authorized membership and all eight onboarding events including the first responsibility and introduction. Count distinct qualifying productions once. Missing evidence stays incomplete. Keep withdrawals in the primary count and explain them separately. This denominator rule is proposed to prevent convenient exclusions.

| Participating productions | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|
| Minimum successes at 60% | 3 | 4 | 5 | 5 | 6 | 6 |

Example only. In eight productions, four completions, one accepted offer awaiting consent and three open searches yield 4/8 or 50%. Completing the pending onboarding changes this to 5/8 or 62.5%. Multiple hires on the first film cannot substitute for that fifth production. No observation window has been selected.

**Supporting evidence.** Record days to first qualified applicant, time to offer and to completed onboarding, expert backlog, verification failures and appeals, drop-offs by step and device, submissions from newcomers, reported abuse, and actual cash and staff hours per successful project. Record paid and unpaid outcomes separately. Use participant feedback to distinguish a difficult interface from lack of opportunities. Publish aggregate results only when groups are large enough to protect individuals.

**Investor evidence.** Present a consented demonstration, actual counts with denominators, founder-assisted interventions, a cost ledger, safety incidents, unresolved constraints and repeat employer interest. Five to ten productions provide a feasibility signal. They cannot establish market share, national fairness or a revenue forecast. Test recurring studio willingness to pay with concrete pilot offers only after evidence of value. Keep applicant access independent of speculative reward systems.

# Film hiring and production research

## What the evidence supports

[FICCI–EY’s 2026 report, filmed entertainment chapter](https://www.ey.com/content/dam/ey-unified-site/ey-com/en-in/insights/media-entertainment/2026/03/ey-stories-scale-and-impact-unlocking-india-s-media-and-entertainment-economy.pdf#page=106) counts 1,972 theatrical releases in India in 2025, including 270 dubbed versions, against 1,823 in 2024. This supports capturing production language separately from interface language. The count cannot establish the number of independent hiring teams, unmet demand, discrimination or willingness to pay.

| Reference and observed feature | Recommendation for MAN-FUND |
|---|---|
| [Talentrack India](https://www.talentrack.in/register/) groups creators by profession, supports portfolios and advertises online auditions. | Let first-time applicants share specific work samples. Measure whether someone outside the filmmaker’s network reaches an interview. |
| [Backstage](https://help.backstage.com/en/articles/12633294-ios-app-features) supports saved searches, mobile drafts, media submissions and virtual auditions. | Restore the exact draft and attachments after sign-in. Test interrupted uploads on a phone. |
| [Casting Networks](https://support.castingnetworks.com/en/articles/11239425) distinguishes availability questions from self-tape requests and can attach script excerpts. | Separate forms from performance files. Give audition material an expiry, confidentiality level and audience. |
| [StudioBinder](https://s.studiobinder.com/wp-content/uploads/2021/09/A-Filmmakers-Guide-to-Script-Breakdowns-E-Book-StudioBinder.pdf#page=50) connects scene elements to shooting schedules and daily requirements. | Turn a hire into a department assignment and first responsibility. Later link responsibilities to scenes, days and resources. |

Treat these as product references. No source code rights or private integrations are assumed. **Pilot hypothesis.** Moving a verified applicant directly into controlled production onboarding can reduce manual handoffs. Ask each participating producer to describe their last hire. Compare the next hire’s time, number of off-platform interventions and completion status. Report referral sources and applicants without previous credits separately, with privacy safeguards. A successful pilot in the founder’s network cannot establish national demand.

## Workflow from concept to release

The model combines [ScreenSkills’ film and television map](https://www.screenskills.com/media/iskiunqf/2756-film-and-tv-drama-career-map-interactive-feb25-final.pdf), its [animation map](https://www.screenskills.com/media/nzln2lpk/2756-animation-career-map-interactive-feb25-final.pdf) and the examples below. The responsibilities and gates are proposed defaults. Departments can overlap on small crews.

| Stage and lead | Work and evidence | If blocked |
|---|---|---|
| Development, creator and producer | Establish concept, ownership, languages, format, dates and budget range. Submit private evidence and receive project verification. | Request missing evidence and keep recruitment unpublished. |
| Financing and preparation, producer and coordinator | Break work into roles, dates and commitments. Distinguish confirmed resources from estimates. Store funder and sponsor conditions privately. | Revise the brief or dates. Avoid exposing the budget to applicants. |
| Recruitment, hiring lead | Publish approved openings, disclose pay, review eligibility, run tests, record decisions and send feedback. | Keep pending applications visible. Resolve verification before a final offer. |
| Engagement, owner and member | Prepare the Vault, agree terms outside it, record acceptance and complete all eight onboarding steps. Confirm the new member can see the correct first assignment. | Route expired cases to the filmmaker and keep protected access closed. |
| Production readiness, director and line producer | Approve a version of the schedule, permissions, budget and crew list. Keep changes traceable. | Reopen affected items for approval. Track location and date changes against applicable permissions. See [India Cine Hub](https://www.indiacinehub.gov.in/index.php/about-us/FAQs). |
| Shoot, assistant director and department heads | Issue call sheets, log takes, continuity, media handoff, incidents, costs and daily progress. | Reassign unfinished work. Restrict welfare reports to authorized recipients. |
| Post-production, post supervisor | Maintain edit versions, picture approval, effects, grade, sound, music and language variants. | A changed cut reopens affected audio, timed text and effects checks. |
| Delivery, mastering lead | Run technical quality checks against each recipient’s specification. Track theatrical packages separately from streaming masters, subtitles and dubbed tracks. | Return defects with timecodes and recheck the replacement. [Netflix’s dubbing guidance](https://partnerhelp.netflixstudios.com/hc/en-us/articles/4650567368979-Dubbing-Supplementals-Scope-of-Work-V1-0) illustrates dependencies for one buyer. |
| Distribution and closeout, producer and distributor | Record rights by territory, format and release window, buyer acceptance, authorized publicity, credits and archive decisions. | Hold unapproved publicity and rescind expired access. |

The first release ends at engagement and onboarding. Later stages inform the data model. A music production can substitute cues and mixes for scenes and picture edits. A short digital release can skip theatrical delivery. Keep platform ownership permissions separate from contractual copyright and distribution rights.

## Role and assessment catalogue

Start with [India’s Media & Entertainment Skills Council qualification packs](https://www.mescindia.org/qualification-packs.php), including Editor MES/Q1401. Map each local role to a relevant occupational standard where available. Save its version and have Indian practitioners review it before use. The examples below are original pilot exercises. A MAN-FUND result is not an official MESC credential.

**Shared professional fields.** Use department, specialties, career stage, formats, working languages, broad location, travel range, remote availability, available dates, tools, work samples, exact contribution, evidence of rights to share, assessment results and optional references. Show only consented professional details. A person can hold several roles across projects. Switching roles must never expand access to another project.

| Department and sample role | Additional profile fields | Short assessment and observable result |
|---|---|---|
| Development, screenwriter | Genres, writing languages | Rewrite a sample beat. Check clarity of motivation. |
| Direction, director or assistant director | Formats, unit experience | Plan coverage for a mock scene. Check continuity. |
| Production, line producer or coordinator | Budget bands, scheduling tools | Resolve a crew clash. Check dates and cost change. |
| Casting, casting associate | Regions, audition formats | Apply a role rubric to anonymous samples. Check consistency. |
| Acting, performer | Languages, performance styles | Submit two readings of a cleared scene. Check response to direction. |
| Camera, cinematographer or camera assistant | Camera systems, reel contribution | Explain framing choices. Check story intent and shot continuity. |
| Lighting, gaffer | Stage experience, visual references | Annotate a lighting reference. Check visual consistency. |
| Grip, key grip | Movement specialties, training | Review a fictional movement request. Identify staffing and safety review needs. |
| Art and design, production designer | Periods, design tools | Make a reference board. Check feasibility against the brief. |
| Costume and makeup, designer or artist | Specialties, continuity samples | Spot mismatches across reference photos. Check traceable notes. |
| Sound, recordist or mixer | Recording formats, mixing tools | Flag dialogue issues in a sample. Check timestamps. |
| Stunts, coordinator | Verified training, prior supervision | Review an incomplete safety plan. Check escalation. No physical demonstration. |
| Special effects, supervisor | Credential scope, supervision record | Identify missing approvals in a fictional brief. No live effects. |
| Visual effects, compositor | Pipeline, shot contribution | Annotate an authorized composite. Check edge and tracking diagnosis. |
| Animation, animator or rigger | Styles, software | Review a motion test. Check timing and pose clarity. |
| Editing, editor | Editing system, genres | Sequence cleared clips. Check continuity and narrative intent. |
| Colour and digital intermediate, colourist | Colour workflows, delivery formats | Match supplied frames. Check consistency against references. |
| Music, composer | Genres, instrumentation | Score a mock cue. Check timing and originality declaration. |
| Dubbing, voice artist or adaptor | Languages, vocal styles | Adapt a cleared line. Check meaning and sync. |
| Mastering and quality control, technician | Delivery formats, validation tools | Identify defects against supplied specs. Check reproducible timecodes. |
| Marketing, publicist | Channels, campaign formats | Design an embargo-aware rollout. Check approvals. |
| Distribution, sales coordinator | Markets, release formats | Spot overlapping rights in a fictional calendar. Check conflicts. |
| Legal and finance, rights coordinator or accountant | Jurisdiction, qualifications, systems | Flag missing releases or reconcile mock invoices. Check evidence trail. |
| Safety and welfare, welfare officer | Training, escalation experience | Route a fictional complaint. Check privacy and independent escalation. |
| Production support, runner or location assistant | Travel radius, logistics experience | Revise a mock movement plan. Check handoffs and timing. |

**Proposed scoring.** Use a short licensed or synthetic exercise. Score execution, response to the brief and professional judgment at 0 (missing), 1 (partial) or 2 (meets the published standard). Trial 5/6 with no missing criterion. Require qualified human sign-off for creative results, an independent second review for disputes and a reason for every decision. Calibrate on common examples before allowing a test to determine eligibility. Keep the approved portfolio route available. A task score cannot substitute for safety qualifications or professional authorization.

**Example.** An editor submits an original practice cut. The expert records 2 for execution, 1 for narrative intent and 2 for judgment, with feedback tied to the cut. Under the proposed threshold this qualifies the editor for multiple openings. A director can still ask for a separate genre-specific test. Do not repurpose an applicant’s work in a commercial production.

## Other participants and boundaries

| Participant | Proposed private fields and access |
|---|---|
| Filmmaker or studio owner | Identity status, organization mandate, project evidence and declared authority. Manage only owned or delegated projects. |
| Producer or coordinator | Assigned unit, approval limits and reporting line. Read only delegated schedules, spend and hiring cases. |
| Investors and sponsors | Mandate, reporting rights, agreed milestones and expiry. Receive authorized summaries only. No automatic crew records or custody of funds. |
| Students and freelancers | Optional institution, availability, mentor or independent samples. Preserve a route without previous professional work. |
| Reviewers, administrators and trust staff | Specialty, conflicts and assigned cases. Review assessments separately from identity evidence. |
| Location, equipment and service providers | Authority to list, service area, availability and permitted uses. Keep precise addresses and contacts private until authorized. |
| Fans and general users | Language, interests and visibility preferences. Public releases and discussions confer no project access. |
| Enterprise studios | Verified organization, authorized signatories and delegated administrators. Keep units separate. Enterprise operations remain outside the initial pilot. |


# Trust, identity checks and Studio Vault

**Research snapshot · 16 December 2026.** The founder’s decisions define the hiring path below. The control designs and tests are proposals. They have not been piloted, priced under contract or cleared by counsel. Confirm current Indian requirements and provider terms before collecting real identity documents or selfies.

## What changes for a filmmaker and an applicant

A verified filmmaker can publish a public crew call. An applicant can apply and interview before the pre-offer identity check. The selected person accepts the final offer in MAN-FUND, then completes protected onboarding. **Accepting a job does not unlock a project.** This separation lets a newcomer review pay, duties and equipment requirements before committing.

| Point in the process | Founder’s decision | Proposed evidence or control |
|---|---|---|
| Publish a role | The filmmaker must pass an ID and live selfie check. No founder shortcut applies. | Verify identity separately from permission to represent a studio. Check both again at publication. A verified person cannot publish for an unrelated studio. |
| Issue an offer | Verify the applicant before sending the offer. Reuse valid verification according to risk. | Check the decision, date and policy version. Trigger review on material identity changes, suspected takeover or a revoked result. Avoid routine recapture of the original documents. |
| Failed verification | Allow a seven-day appeal. Delete successful originals. | Separate an inconclusive camera or network failure from a rejected identity. Show the reason, deadline and review route. Restrict evidence to designated reviewers. Resolve the retention issue below before intake. |
| Accept in MAN-FUND | The applicant accepts the final offer before Vault onboarding. | Save the exact offer version, terms, actor and time. A changed offer requires fresh acceptance. Retrying the same action cannot create two agreements. |
| Enter Studio Vault | Complete mandatory protected onboarding. | Check the right person, current project invitation, consent version, approved client, fresh authentication and assigned role. A blocked entry grants no file access. Handle the accepted offer separately under the agreed hiring policy. |

Give applicants a way to test device compatibility before accepting. Use a dummy document without production data. Measure how many otherwise qualified users cannot complete this check, especially applicants with only a phone.

## Identity evidence in India

**Separate five claims.** A verified address or phone demonstrates access to that channel. A live selfie checks whether a person appears present. Matching the selfie to an ID, validating the document with the issuer and checking someone’s authority to hire are distinct steps. None establishes artistic skill, a safe workplace or guaranteed payment. Display specific badges and explain what they cover. [NIST identity proofing guidance](https://pages.nist.gov/800-63-4/sp800-63a.html) distinguishes evidence validation from matching a person to that evidence. Use it as a technical reference. Indian law governs the local compliance review.

**Offer a viable alternative to Aadhaar.** For example, assess an issuer-verified driving licence or another approved photo ID plus the same live check. Confirm document availability and eligibility before listing it as supported. Keep the legal name separate from the public stage name. Never give hiring teams the ID or selfie. [DigiLocker onboarding guidance](https://www.digilocker.gov.in/assets/FAQ%20DL%20EL_onboarding.pdf) describes scope-specific API permissions. Access for MAN-FUND remains unconfirmed.

- [Aadhaar Act §§4 and 8A](https://uidai.gov.in/en/aadhaar-act) and [UIDAI regulations 5–6, 13A and 16B–C](https://uidai.gov.in/images/The_Aadhaar_Authentication_and_Offline_Verifications_Regulations_2021-_Clean_copy-30122025.pdf) address voluntary use, meaningful alternatives, notice, consent, registration and digital signature verification. A photograph of a card alone is inadequate. For the specified Aadhaar App routes, confirm registration as an offline verification seeking entity, permitted use and charges with UIDAI.
- Section 8A limits collection, use and storage of Aadhaar numbers and biometric information by offline verifiers. Keep Aadhaar data out of ordinary uploads, analytics, public watermarks and duplicate detection. A generic selfie service must not receive Aadhaar material by default. Have counsel and UIDAI confirm any proposed combination of offline verification and a separate live comparison. [UIDAI’s offline verification handbook](https://www.uidai.gov.in/images/OVSE_Playbook.pdf) describes selective disclosure.
- [AWS Face Liveness](https://docs.aws.amazon.com/rekognition/latest/dg/face-liveness.html) is a candidate for an approved non-Aadhaar flow. The result is probabilistic and may include reference and audit images. [AWS’s FAQ](https://docs.aws.amazon.com/rekognition/latest/dg/face-liveness-faq.html) lists Mumbai, requires its Amplify SDK and describes an opt-out for service improvement. Confirm data handling, disable secondary use where available and verify deletion across the provider and backups. A trained reviewer should handle uncertainty, name transliteration, poor cameras and accessibility exceptions without waiving proof.

## Privacy deadlines and the deletion conflict

The [Gazette notification G.S.R. 843(E)](https://www.meity.gov.in/static/uploads/2025/11/c56ceae6c383460ca69577428d36828b.pdf), [DPDP Rules 2025, Rule 1](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf#page=24) and [December corrigendum](https://www.meity.gov.in/static/uploads/2025/12/3c7ebbae0e5456f493f486e6845df86b.pdf) establish a phased rollout tied to official publication. The Gazette bears the date 13 November 2025. A [Delhi government implementation calendar](https://it.delhi.gov.in/sites/default/files/IT/circulars-orders/annexure-i.pdf) counts from 14 November. Use the earlier date for readiness and confirm the operative dates before launch.

| Readiness date | What matters for MAN-FUND |
|---|---|
| 13 November 2025 | Definitions and institutional provisions commenced. |
| 13 November 2026 | The Consent Manager provisions entered their scheduled phase. An app recording its users’ choices should distinguish that function from offering a registered Consent Manager service. |
| 13 May 2027 | The 18-month phase covers core processing, notices, security, children, rights and breach duties, including section 9 and Rules 5–16. Build for them before inviting users. |

**Resolve before live checks.** The [2011 sensitive data rules](https://upload.indiacode.nic.in/showfile?actid=AC_CEN_45_76_00001_200021_1517807324077&filename=GSR313E_10511%281%29_0.pdf&type=rule) address facial patterns used for authentication. Assess applicability during the transition, including consent, purpose, security and retention. [DPDP Rules 6 and 8(3), pp. 26–27](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf#page=26) contain one-year retention provisions covering specified personal data and logs, including processing by vendors. Rule 8(3) refers to Seventh Schedule purposes.

Ask counsel to map these requirements separately to raw ID images, live frames, failed attempts, appeal evidence, a minimal verification receipt and security events. Preserve the founder’s deletion goal. Prefer a live check that returns a minimal result and avoids persistent copies. Verify whether a receipt suffices, whether any original must be retained and when an open appeal ends. Avoid promising immediate erasure from every system until the provider, storage, backups and legal basis support it. A seven-day appeal period alone does not establish a retention rule.

**Children.** [DPDP Act §§2(f) and 9](https://www.meity.gov.in/static/uploads/2024/02/Digital-Personal-Data-Protection-Act-2023.pdf#page=8) define a child as under 18 and address verifiable parental consent, harmful processing, tracking, behavioural monitoring and targeted advertising. [Rule 10 and the Fourth Schedule](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf#page=27) set conditions and limited exceptions. A student account does not automatically qualify. The team proposes an adult-only pilot. Before admitting minors, review age assurance, guardian authority, casting safeguards, private messaging and employment restrictions. Parental consent alone cannot justify every monitoring feature.

**Incidents.** [CERT-In’s directions, clauses ii–iv](https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf#page=2) address specified incidents within six hours of notice, an incident contact and 180 days of ICT logs for covered entities. Confirm scope and location requirements, with an India-based log copy as a conservative design. Under [DPDP Rule 7](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf#page=26), once operative, affected people and the Board receive initial breach notices without delay. The detailed Board update normally follows within 72 hours of awareness. Drill both clocks. Keep secrets, sensitive images and message bodies out of security logs.

## Login, permissions and the cost of verification

Use one identity service with a distinct, short-lived Vault session. [Keycloak](https://github.com/keycloak/keycloak) offers an Apache-2.0 candidate for [social identity linking, authenticator codes and passkeys](https://www.keycloak.org/docs/latest/server_admin/index.html). Confirm ownership before linking a second login. Save progress on the server, recheck permission after login and resume only the correct account’s draft. Require explicit reconfirmation before replaying any offer or contract action.

- [WebAuthn](https://www.w3.org/TR/webauthn-3/) can confirm local user verification. A PIN or biometric may unlock the credential. MAN-FUND receives a signed response while the fingerprint stays on the device. This cannot establish worksite attendance. Evaluate any location or selfie attendance proposal separately.
- [NIST authentication guidance](https://pages.nist.gov/800-63-4/sp800-63b.html) excludes email as an out-of-band authenticator and restricts telephone-based authentication. Use email and SMS for contact verification and alerts. Prefer a passkey for sensitive actions and evaluate an authenticator app plus password as a fallback. Do not let account recovery bypass Vault checks.
- [CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS) governs browser cross-origin access. [Check authorization on every request](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html), including file previews, search snippets, notifications, exports and background jobs. Deny access unless current membership and specific permissions allow it. Protect cookie sessions against cross-site requests.

[TRAI’s guidance](https://www.trai.gov.in/advice-to-senders) covers bulk OTP senders. Budget for principal entity registration, approved headers, content templates, identifiers and applicable consent requirements. [AWS India routes](https://docs.aws.amazon.com/sms-voice/latest/userguide/registrations-sms-senderid-india-routes.html) distinguish local DLT routes from the more expensive international default. Confirm the route before a live test.

[MSG91’s India price table](https://msg91.com/in/pricing/otp) was cited in the earlier cost illustration at ₹1,250 for 5,000 OTP messages at ₹0.25 each before applicable tax. For 1,000 users averaging 1.3 messages, consumption at that rate is ₹325, while purchasing that package costs ₹1,250. This illustration excludes registration and other fees. [AWS pricing](https://aws.amazon.com/rekognition/pricing/) meters liveness checks separately from other analysis. Get a Mumbai quote covering retries, document verification and manual reviews. Local simulations can use fictitious IDs, a test mailbox and simulated codes. They establish neither live identity assurance nor free delivery.

## What a protected browser can enforce

[Safe Exam Browser](https://safeexambrowser.org/download_en.html) is an installed kiosk client for Windows, macOS and iOS. Its current list omits Android and Linux. The [Windows source](https://github.com/SafeExamBrowser/seb-win-refactoring) uses MPL-2.0. Test the unmodified client first. Confirm commercial suitability, distribution terms and support separately. Its [configuration check](https://safeexambrowser.org/developer/seb-config-key.html) can help a compatible server verify the client settings. It cannot certify an entire personal device.

Test sign-in before committing. [Google may reject embedded login](https://developers.google.com/identity/protocols/oauth2/native-app). Try signing in through a supported system browser, then exchanging a short-lived, single-use handoff tied to the candidate, project and approved client. Recheck identity inside the protected session. Test passkeys, accessible input, conferencing and camera requirements on actual devices. Keep only permitted basic functions available on an unsupported device. Show how to get help without exposing the project.

[Android’s native secure window flag](https://developer.android.com/security/fraud-prevention/activities) restricts screenshots and insecure displays with documented limitations. [Apple’s screenshot notification](https://developer.apple.com/documentation/uikit/uiapplication/userdidtakescreenshotnotification) arrives after capture. [FairPlay video protection](https://developer.apple.com/documentation/uikit/uiscreen/iscaptured) has distinct audio limitations. [Encrypted Media Extensions](https://www.w3.org/TR/encrypted-media/) provides a browser interface to encrypted playback. It supplies neither a complete DRM service nor controls for PDF scripts. Even [managed desktops with watermarking](https://learn.microsoft.com/en-us/windows-365/enterprise/watermarking) cannot prevent another camera photographing a screen. Promise restricted access, traceable previews and tested capture controls only on supported clients.

## Device readiness record
| Device test | Required evidence before supporting protected operations |
|---|---|
| Desktop and mobile web | Complete all routine steps with keyboard, touch and supported assistive software. Document offline behavior and ensure no protected content survives logout. |
| Approved lockdown client | Record device, OS, client version, configuration verification, session expiry, reauthentication and successful denial after revocation. Use a marked synthetic document. |
| Unsupported phone | Deny confidential bytes. Show a choice of equivalent non-confidential work, supervised approved device, loan device or extension. Confirm the applicant keeps their place. |
| Client unavailable mid-task | Save only allowed state, invalidate the protected session and issue a fresh invitation after policy checks. Never switch an open protected task to an ordinary browser. |
| External camera and recording | Explain the residual risk. Test watermark readability under cropping and compression without collecting unnecessary personal information. |
**Pilot gate.** Publish a tested matrix by operation rather than an overall mobile-ready badge. For a phone-only candidate, record whether an alternative was offered, accepted and completed. Track cases that remain blocked separately from voluntary withdrawals. Review any unequal drop-off before recruiting the next production.

## Media protection and evidence to collect

1. **Quarantine uploads.** Stream to an isolated, encrypted area with limited lifetime. Check permitted formats, signatures, size, decoded dimensions and duration. Scan in isolated workers, re-encode safe previews and strip unneeded location metadata. Keep originals out of the application database. A stalled check keeps publication blocked. [OWASP upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html) recommends several independent controls.
2. **Separate integrity and confidentiality.** [SHA-256](https://csrc.nist.gov/pubs/fips/180-4/upd1/final) produces a digest. Record distinct digests for the incoming file and each transformed version in a protected audit record. Use TLS, private storage, managed keys, rotation and [authenticated encryption](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html) such as AES-GCM through a vetted library. A digest alone proves neither ownership nor secrecy.
3. **Screen before publication.** [Moderation confidence thresholds](https://docs.aws.amazon.com/rekognition/latest/dg/moderation-api.html) trade missed content against false alarms. Automatically quarantine suspected violations, restrict review and alert the trust team with a case reference. Human review before a permanent ban is a proposed safeguard requiring founder approval. Measure errors on representative film material. General image classification does not clear text, audio or every video frame.
4. **Build protected previews.** Evaluate [Apache PDFBox](https://pdfbox.apache.org/) for rendering pages, [Sharp](https://sharp.pixelplumbing.com/api-composite/) for images and [FFmpeg filters](https://www.ffmpeg.org/ffmpeg-filters.html) for video. Review the [actual FFmpeg build licence](https://ffmpeg.org/legal.html). Render the diagonal viewer handle, opaque viewer reference and central MAN-FUND logo into the derivative. Never print a private phone number, email, IP or government identifier. Protect the private reference lookup. Visual marks cannot cover standalone audio. Require an approved audio treatment or withhold preview of that format.
5. **Recheck access during playback.** [S3 presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) can be reused by whoever holds them until expiry. Keep downloadable originals private. Serve short previews through an authorization check, isolate caches per viewer and stop future requests on revocation. Bytes already delivered cannot be recalled.

**Evidence required before a real pilot.** Run these checks with synthetic files and accounts first. Record device versions, actual results, unresolved defects and the retest date.

| Scenario | Expected result |
|---|---|
| A studio owner, founder or delegate lacks clearance | Publishing or sending a restricted offer fails with an audit entry. |
| A live check times out or someone appeals just before the deadline | Support can recover the case without granting access or losing a timely appeal. |
| A candidate accepts twice, changes devices or refuses Vault consent | One acceptance remains. The project stays locked until all conditions pass. |
| Two viewers open one file, then one loses access | Each preview shows the right mark. New requests from the revoked session fail. No shared cache leaks another viewer’s copy. |
| A scanner stops, a format is unsupported or storage is restored | No unreviewed file becomes visible. Deleted evidence stays inaccessible after recovery. |
| A phone-only applicant or screen-reader user tries onboarding | Eligibility and help appear before acceptance. Record completion and abandonment by device and accessibility need. |

Track cost per completed verification, retry and appeal rates, overturned decisions, time from accepted offer to authorized entry, blocked devices, preview latency and rendering cost per viewer-minute. Separate observed pilot figures from targets and vendor claims.


# Architecture and data ownership

**Proposed architecture.** One NestJS application owns the business rules. Run background processing in separate workers with narrower credentials. PostgreSQL stores decisions and relationships. A private object store holds assets. An identity service authenticates the account. This keeps acceptance, authorization and onboarding consistent while permitting independent replacement of verification, media and assessment products.

## One editor, two productions

A filmmaker posts an editor role at ₹5,000–₹8,000 per day. A newcomer uses verified educational evidence and a submitted editing assessment. An expert decision is late. MAN-FUND timestamps the application as provisional. The filmmaker may review it, but a final offer waits for qualification, a ready Vault and a valid government ID and live selfie result. The parties negotiate ₹4,500 per day. The candidate sees that alongside the original range, accepts outside the Vault and starts onboarding. Production B can see the reusable qualification with permission. It cannot see Production A’s clip, feedback, pay or membership.

## Boundaries and dependencies

- **Browser to server.** Same-origin sessions use Secure, HttpOnly cookies, appropriate SameSite, CSRF checks on changes and rotation at login. Allow only needed origins for any cross-origin clients. [CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS) governs browser access to responses. Authenticate each protected request and authorize its action on that exact object.
- **Login versus identity evidence.** Link Google or another provider only after reauthentication and proof of both accounts. Never merge by a shared email alone. Normalize usernames for a unique database index, handle races, reserve names, audit changes and preserve the immutable user ID. Verify email and phone, offer authenticator apps and passkeys, and document email or SMS recovery paths. Require stronger step-up for sensitive operations. Keep recovery codes hashed and revocable. Block the last account unlink unless recovery is available.
- **State and recovery.** Save server-side drafts by user, object and revision. Reauthenticate with a signed, expiring reference to an allowed route. Recheck authorization and restore the last saved draft. Reject another account’s resume. Keep offline caches to low-risk public assets. Do not cache scripts, ID media, offers or tokens offline. Retry uploads in parts and show an unsaved indicator before exit. Resolve concurrent revisions explicitly.
- **Business modules.** Identity proof, projects, portfolio, hiring, assessments, offers, Vault, messaging, media, search and reporting expose small service interfaces. The offer service reads eligibility decisions, never raw documents. The verification adapter returns status, assurance level, reason code, expiry and provider reference. A replacement adapter must pass the same contract tests. Keep business rules out of views, file converters and vendor webhooks.
- **Isolation.** Separate origins or session audiences for assessment rooms and the Vault. Use distinct project grants, object paths and short sessions on the shared backend. Derive project context from a checked membership or invitation. Do not trust a client-supplied project ID as proof. Set database context per transaction. Use a non-owner runtime role without bypass privileges and force row security where appropriate. Test pooled connections to prevent context carryover. Use a separate migrator.
- **Assisted operations.** Support staff can trigger a reset workflow without seeing passwords or impersonating users. Require a reason, expiry and audit for elevated support access. Notify an independent team member of unusual grants. No standing founder exemption for evidence. Emergency service recovery should restore availability without granting application-level read access to private films.

## Data model and constraints

The diagram in this pack shows principal relationships. Use stable opaque primary keys. All tenant records carry the authorized project or organization scope. Foreign keys, composite references and unique constraints protect those boundaries. Record timestamps in UTC and display the relevant zone. Avoid storing secrets or unredacted documents in general tables.

| Domain | Records and key relationships | Enforced invariant |
|---|---|---|
| People | Account 1:N LoginIdentity, RoleProfile, Consent, ProofCase. Organization M:N Account through OrgMember. Role M:N Permission. | Unique issuer and subject. A profile is a professional claim, separate from an access grant. |
| Authority | Principal M:N Group. ScopedGrant links principal or group to role, resource, expiry and delegation. | Explicit deny, suspension, expiry or withdrawn scope wins. No grant to exceed the issuer’s authority. |
| Project | Owner 1:N Project. Project 1:N Evidence, Listing, Department and 0:1 Vault for the pilot. | Verify project and owner before publication. Private evidence and budget remain outside search. |
| Eligibility | Account 1:N PortfolioItem, AssessmentAttempt, Credential. Rubric 1:N versions. Attempt 0:1 project scope. | Keep a role and version on results. Only reusable credentials cross projects. Separate portfolio restrictions from account suspension. |
| Recruitment | Listing 1:N ListingVersion and Application. Application 1:N Round, Decision and OfferVersion. | One active application per person and listing. Preserve submission time, range, currency, units and source version. |
| Offer | OfferVersion 0:1 Acceptance. Acceptance 1:1 Engagement. Engagement 1:N OnboardingStep with unique step code. | Exactly one accepted version per engagement. No stale acceptance. Commit acceptance plus notification outbox atomically. |
| Vault | Vault M:N Account through Membership. Member 1:N Assignment. Room M:N Account via expiring RoomInvite. | A room invitation grants no project role. Distinguish assigned permissions from activated access. |
| Protection | Asset 1:N Rendition and AccessGrant. VerificationCase links to isolated expiring evidence. AuditEvent records actor, scope, action, result and reason. | Never record ID bytes, secrets, message bodies or full sensitive URLs in audit. Delete derivatives and temporary copies by policy. |
| Expansion | Resource 1:N Availability, Enquiry, Hold. Event 1:N TicketClass and RSVP. Project 1:N Scene, CostItem, Claim and RightsRelease. | No overlapping exclusive bookings. No self-approval. Restrict event, commercial and project scopes separately. |

## Minimum permission matrix

Each cell assumes the relevant scope and a valid account. Deny all other operations. A person may carry several scoped roles. Apply conflict checks before assignments, especially when a reviewer also applied.

| Actor | Allowed actions | Explicit boundary |
|---|---|---|
| Applicant | Manage own profile, apply, see own rounds, respond to offers and access assigned tests. | No other application, panel notes or production files. |
| Filmmaker or owner | Submit project, delegate allowed hiring tasks, create Vault, issue eligible offers and manage own production. | Cannot grant themselves ID review. Full project control needs lockdown. |
| Producer or coordinator | Schedule, shortlist or approve specific work when delegated. | No ownership transfer, blanket spend or unrelated department access. |
| Expert | Review assigned sample, view rubric and return feedback. | No identity files, raw account contact or final hiring authority. |
| Verification officer | View evidence only for assigned cases with reason, temporary grant and audited access. | Automatic expiry. No bulk export or unrelated cases. |
| Trust, support and founder | Work assigned queues, manage allowed groups or view limited status and aggregate metrics. | No implicit access to submissions, identity scans, private messages or reported allegations against themselves. |
| Member and department lead | See department, permitted assets, tasks and assigned team. Lead may assign within scope. | No peer pay or unauthorized documents. Removing membership revokes derived access. |
| Funder, fan or lister | View explicitly shared summaries, public information or own listings and enquiries. | No production control or access through search suggestions. |

## API contracts to prototype

| Operation | Preconditions and writes | Failure and retry |
|---|---|---|
| POST /api/v1/opportunities/{id}/applications | Validate actor, listing version, eligibility evidence and deadline. Stamp provisional or eligible. | Same idempotency key returns the original receipt. Closed posting rejects a new submission. |
| POST /api/v1/rooms/{id}/sessions | Check assigned candidate, consent, material label, supported lockdown session and expiry. | Deny unsupported access. Return an alternative request path without disclosing the asset. |
| POST /api/v1/applications/{id}/offers | Lock vacancy, confirm issuing permission, eligible route, ID and selfie check, verified project, Vault and deadline. | Missing checks return a safe reason and pending state. Never expose provider evidence. |
| POST /api/v1/offers/{id}/accept | Check addressee, version, current offer and terms. Save original range and negotiated amount. | Reject stale versions. Repeating after lost response returns the same engagement. |
| POST /api/v1/engagements/{id}/steps | Validate each prerequisite against the server. Stamp versioned consent and membership. | Refusal or interruption stays pending. Expiry returns to filmmaker. Reject attempts to skip steps. |
| GET /api/v1/search | Filter by membership and purpose before ranking, counting and highlighting results. | On authorization uncertainty omit results. Revocation invalidates suggestions, caches and previews. |


## State transitions that need explicit tests

**Publication.** Draft → submitted → evidence review → verified → published → paused, filled or closed. Corrections return to draft. A material change to ownership, terms or evidence triggers review. Keep the prior offer snapshot unchanged.

**Candidate.** Applied or provisional → screened → rounds → selected → negotiating → offer issued → accepted → onboarding → ready. Allow withdrawal, rejection with feedback and a new offer version. A declined offer can close or return to negotiation by mutual choice. A pending expert decision must not erase the original application date.

**Access.** Invited → authenticated → disclosures reviewed → consent recorded → device checked → role assigned → limited dashboard → first responsibility acknowledged. Only onboarded, permitted members can request restricted operations. Treat confidential work as a fresh access decision on every request. Expired onboarding is sent to the owner. No automatic cancellation.

**Reliability.** Use one transactional outbox row per domain event, an idempotent consumer and bounded retries with a dead-letter queue. Authenticate external callbacks, check event IDs and reject stale state changes. Use additive fields, expand and backfill before switching readers, preserve the prior API version during migration, and prove rollback with a restored snapshot.


# Route inventory and data flow
The common prefix is /api/v1. Resource IDs denote server-validated objects. These are contract families to specify in small changes. The original generic application transition is limited to hiring stages. Offer and membership actions have dedicated guards.
| Team route family | Implementation boundary |
|---|---|
| GET /health/live • GET /health/ready | Liveness/readiness; no internal secrets. External health checks. |
| GET /me • PATCH /me | Current identity/preferences. Self. |
| GET /profiles • GET /profiles/{id} • PATCH /profiles/me | Public searchable projection and own edit. Public fields / self. |
| POST /account/consents • GET /account/data-export | Versioned consent and rights. Self. |
| GET /capabilities/me | Resolved groups and context. Self. |
| POST /organizations • POST /organizations/{id}/members | Organization governance. Verified organization admin. |
| POST /opportunities • POST /opportunities/{id}/publish | Draft/review/publish. Approved publisher. |
| GET /opportunities • GET /search | Search public authorized data. Public / filtered. |
| POST /opportunities/{id}/applications • GET /applications/mine | Apply and track. Applicant. |
| POST /applications/{id}/transition | Shortlist/offer/reject. Owner and transition policy. |
| POST /projects • GET /projects/{id} • POST /projects/{id}/members | Project creation and assignments. Verified owner / scoped admin. |
| POST /projects/{id}/files/upload-intents • GET /files/{id}/preview | Private media flow. Project ACL + step-up. |
| POST /engagements/{id}/completion • GET /credits | Evidence and credits. Participants / public visibility. |
| POST /resources • GET /resources • POST /resources/{id}/enquiries | Discovery and enquiries. Verified lister / authenticated asker. |
| POST /posts • POST /questions • POST /events • POST /events/{id}/rsvps | Community and free event core. Eligible user / owner. |
| POST /reports • GET /admin/reports • POST /admin/reports/{id}/decisions | Moderation case management. Reporter / trust group. |
| GET /notifications • PATCH /notification-preferences | User notices. Self. |
| GET /admin/audit • PATCH /admin/feature-flags/{key} | Admin operations. Explicit elevated permission plus MFA. |
**Defer by default.** Keep credit, resource, social and event endpoints absent until their policy is approved. Organization and group administration can start with local fixtures. Document all enabled operations with the API checklist in CHECKLISTS.md.
## Four flows to test
1. Web → same-origin API → session and scoped policy → PostgreSQL → public projection. A search event carries references only. Read current permissions again before delivery.
2. Applicant → one interview room → isolated assignment → expiring rendition. The room audience cannot obtain a project grant. A withdrawn invitation stops playback on the next request.
3. Upload → private quarantine → restricted processor → scan and transform → approved reference → authorized viewer. The object path alone never authorizes a read.
4. Report → independent triage → provisional measure → human decision → appeal → evidence disposal. Restrict an implicated administrator in every projection, including analytics and export.

# The wider product and its dependencies

The first release ends when a member can see the team and first assignment. This chapter covers the rest of the founder’s request. These are proposed extensions. The recruitment inbox, safe search, reports and access controls must already work for the pilot.

## Community, discovery and messaging

**Professional network.** Take the public portfolio, follow and connection patterns from Instagram and LinkedIn as design references. Show the person’s chosen professional name, specialties, availability and approved reel. Separate a one-way follow from a connection invitation, a message request, a hiring relationship and consent to disclose a contact. Each needs its own revoke action. Apply blocks across search suggestions, mentions, DMs and notifications. A recruiter can request a sample without learning the applicant’s phone number.

**Inbox.** Use one conversation per application or enquiry, with participants, decision history, attachments and status. Add message requests with rate limits and block/report before general direct messaging. Use access-checked links for files. Separate private notes from candidate feedback. Send interview calendar links with timezone, rescheduling and joining instructions. Start with manually supplied Meet, Teams or Zoom invitations. No meeting recording by default. Remove former participants from future updates.

**Questions, posts and fan spaces.** Compare Discourse and its accepted answer plugin with the desired Quora and Reddit mechanics. Support tags, replies, edit history, one reversible vote per person and target, reporting, moderator reason, appeal and deletion. Separate entertainment popularity from job ranking. Let community members choose interests and channels following [Discord onboarding](https://support.discord.com/hc/en-us/articles/11074987197975-Community-Onboarding-FAQ). Membership of a fan club grants no professional permissions. Test blocked authors, coordinated voting and leaked spoilers. Route whistleblowing to an independent queue with no access for an accused moderator.

**Search.** Start with full-text indexes and [trigram matching](https://www.postgresql.org/docs/current/pgtrgm.html) for names and typos. Filter profiles, jobs, projects, resources, posts, Q&A and events by city, language, date, department, visibility and availability. Rank by relevance and freshness, disclose promoted content and exclude paid boosts from hiring. Keep a separate protected project search. Verify that a revoked member gets no result, suggestion, count or snippet. Consider [pgvector](https://github.com/pgvector/pgvector) only if a labeled benchmark shows that semantic matching improves recall without bypassing access filters.

## Events, ticketing and release news

The Luma comparison uses published documentation. Browser permission prevented a live walkthrough. No visual or feature parity claim is made.

| Observed pattern | MAN-FUND implementation proposal | Acceptance example |
|---|---|---|
| [Event setup](https://help.luma.com/p/creating-an-event) and [registration](https://help.luma.com/p/event-registration-process) | Authorized host, calendar, venue visibility, online link, timezone, accessibility, capacity, registration questions and approval. | Reveal a private meetup address only to approved guests. Handle cancellation and notices. |
| [Guest management](https://help.luma.com/p/managing-your-guest-list) and [waitlist](https://help.luma.com/p/waitlist) | Separate invited, pending, approved, waitlisted, cancelled and attended. Use atomic capacity changes. | Two approvals for one seat confirm only one. Promote the next eligible guest after release. |
| [Ticket types](https://help.luma.com/p/setting-up-ticket-types) and [check-in](https://help.luma.com/p/check-in) | Start with free RSVPs, revocable QR references and scoped check-in staff. Evaluate pretix before paid ticketing. | A screenshot of an already scanned pass cannot admit a second guest. Reconcile offline conflicts. |
| [Luma API](https://help.luma.com/p/luma-api) and [webhooks](https://help.luma.com/p/webhooks) | API use requires Plus for the relevant calendar. Do not base the free plan on live synchronization. | Deduplicate external updates. Preserve local moderation decisions on replay. |

**Media feed.** Connect trailers, poster launches, reviews, watch parties, polls, re-releases and box-office updates by title, edition, territory and language. Start with verified publishers and editorial links. Every source needs a named owner, permitted uses, attribution, territory, expiry and takedown path. No free commercial data source for all of these needs has been demonstrated.

- [TMDB](https://developer.themoviedb.org/docs/faq) distinguishes commercial permissions and attribution. Obtain terms for intended use, including imagery. [IMDb datasets](https://developer.imdb.com/non-commercial-datasets/) have personal and non-commercial limits. Do not mirror either catalogue into a commercial service without permission.
- [BookMyShow terms](https://in.bookmyshow.com/terms-and-conditions) restrict unauthorized scraping. Prefer authorized links or a partner feed. Do not claim seat inventory or live sales from public listings. The prompt’s “DMDB” needs provider identification. Keep that connector off.
- For permitted feeds, run an hourly scheduler within provider quotas. Store source ID, external ID, revision, publication time and rights expiry. Validate, deduplicate, moderate and publish. Retry with backoff, mark stale records, stop on revoked rights and propagate corrections. Keep criticism attributed. Generate opt-in newsletters with unsubscribe and quiet hours. Test duplicate trailers, conflicting collection figures and embargoed publicity.

## Equipment, locations and services

Use classifieds discovery and IndiaMART-style enquiries. Evaluate [Osclass](https://github.com/osclass-classifieds/osclass) as a listings reference and [Sharetribe’s licence](https://github.com/sharetribe/sharetribe/blob/master/LICENSE) before considering any reuse. Prefer the existing verified profile, project inbox and authorization model. Do not import checkout or public prices.

1. Verify lister and listing authority. Capture category, permitted use, coarse location, quantity, images, restrictions, availability, expiry and safety notes. Moderate unrelated promotion. Store precise addresses privately.
2. Enquiry fields include requester, project reference, resource, dates and zone, quantity, intended use, access needs, message and contact-sharing preference. Explain that parties settle terms independently. Send an in-app receipt without disclosing contact data.
3. Owner requests clarification, declines or proposes a time-limited hold. Requester confirms or releases. An enquiry alone changes no availability. Support available, held, reserved, in use, maintenance, closed and expired. Compute visibility from intervals. Use a separate unit per exclusive item or an atomic quantity ledger. [PostgreSQL ranges](https://www.postgresql.org/docs/current/rangetypes.html) support exclusion constraints for overlaps.
4. Completion releases inventory and records mutual confirmation. Cancellation reopens the interval. Notify affected parties, retain minimal dispute evidence and verify no blocked party can retrieve addresses from prior links. Test two requests for the final unit, daylight changes and a lapsed hold.

## Studio operations after onboarding

**Production lock.** Freeze a version of scope, department leads, schedule, budget, cast, permissions and rights when the owner approves. A request to change a locked item records reason, impact and approver. Reopen affected dependencies, never overwrite an approved baseline. For a rejected sound mix, return the mix to revision and mark dependent masters stale. Keep picture approval intact when unaffected.

**Graph and boards.** Model project → department → task → person, with edges to scene, asset, receipt and approval. Show planned, current and overdue work, current versus baseline spend, open risks and the next approval. Clicking a node returns permitted detail. Dragging changes a dependency only after cycle, permission and version checks. Provide a keyboard-accessible list. Prevent hidden totals from revealing restricted budgets. Adapt Kitsu for shots or OpenProject for schedules after a comparison test.

**Attendance and expenses.** Record shifts, exceptions and corrections. Evaluate optional location at check-in with a clearly stated purpose and a manual alternative. Avoid continuous tracking. A passkey can confirm local user verification without handing MAN-FUND a fingerprint. Do not equate device unlock with physical attendance. Require separate necessity and privacy review for selfies and precise location. Keep evidence from the public portfolio. Expense flow goes from draft to receipt checks, claimant confirmation, departmental review, independent approval, returned or approved, then recorded settlement. OCR proposes values. Flag duplicate receipt hashes, preserve a private original where required and watermark authorized views. Test currency rounding, edited receipts, missing GPS and self-approval.

**Daily reports.** At project-local close, snapshot tasks, overdue items, decisions, spend variances and unresolved issues. Send a short role-filtered digest with an authenticated link, no identity documents, private messages or complaint details. One job per project, recipient and date. Retry safely and track delivery without duplicating mail. Give producers detailed authorized figures and sponsors only approved milestone summaries.

**Funding and rights.** Keep committed, received, spent, reserved, refunded and in-kind amounts separate, derive availability from validated ledger events and never count a promise as cash. Maintain private sponsor deliverables and acceptance evidence. Investor onboarding, settlement, escrow, waterfall distributions, ticket refunds, donations and rewards require separate commercial, legal and provider review. The current marketplace never handles payments. Preserve release versions, approvals, rights expiry, permitted territories and contributor acknowledgements for a later press kit and rights export. An export is evidence for buyer review, not a legal clearance certificate.

**Credits and badges.** Keep the credit system deferred. A later professional credit may link role, actual contribution, project, dates and a corroborating owner or release record with a dispute route. Separate claimed work, verified evidence, identity and skill results. No point calculation, automatic reward or financial entitlement is assumed.

## AI and moderation

The initial AI tasks are draft feedback and reviewer assistance. Later candidates are metadata suggestions, semantic retrieval, receipt extraction, summarized daily reports and suggested event tags. Start with a deterministic baseline. Evaluate [llama.cpp](https://github.com/ggml-org/llama.cpp) locally only after checking model weights, commercial terms and memory. Use synthetic data first. Never send raw identity, audition or Vault material to an outside model by default.

Evaluate [NSFWJS](https://github.com/infinitered/nsfwjs) only as an image screening candidate. Reject trust in client-only decisions. Video needs separately tested temporal coverage. General images, dialogue, text and audio require distinct controls. Test false positives on costumes, stage makeup and medical scenes. Log detector version and reviewer overrides. Keep flagged media invisible and alert the assigned trust team. The original request for automatic permanent bans conflicts with the risk of misclassification. The proposed review and appeal safeguard is open for approval.

Record prompt and model versions, evidence references, corrected drafts and reviewer identity. Treat uploads as untrusted data. Restrict tools and retrieval by role. No model may change access, issue an offer, make the final creative assessment or publish an unsupported allegation. If inference fails, route to a person and preserve the application timestamp.


# Integration experiments

**Recommendation.** Adopt small libraries inside the app. Evaluate existing business software through its documented interfaces with synthetic projects. Keep the external application that actually removes the most work, and reject a dependency that requires a second source of hiring decisions or more support than the pilot team can provide. This is a source review, not a claim that an integration has passed testing. All choices below are proposals.

## Where an existing product can carry the first release

### Hiring and configurable interviews

Consider [Frappe HR](https://github.com/frappe/hrms) in a disposable comparison only. The following descriptions are experiment designs. The repository decisions later in this manual control adoption. Its [recruitment workflow](https://docs.frappe.io/hr/recruitment) already connects openings, applicants, interviews, offers, appointment letters and onboarding. Use the [Frappe REST API](https://docs.frappe.io/framework/user/en/api/rest) from the server. Keep its administrative screens private. A verified filmmaker publishes through MAN-FUND, which creates an opening in the recruitment service. Synchronize interview rounds, panel feedback and scheduling by opaque IDs. Let MAN-FUND authorize every release of an offer or Vault permission. A volunteer or freelance engagement must not automatically create a payroll employee.

Run two productions with the same candidate and different panelists. Check that a reviewer cannot see the other project, an unverified candidate cannot receive an offer through an alternative admin action, and replaying an acceptance creates only one engagement. If the suite cannot enforce that boundary, keep it as a workflow reference. For a TypeScript client, [XState](https://github.com/statelyai/xstate) under MIT can represent allowed transitions. The server must independently enforce them. [Frappe Framework](https://github.com/frappe/frappe) is MIT, while the HR application is GPL-3.0. Do not treat the application as MIT.

### Portfolios and media intake

Evaluate [Reactive Resume](https://github.com/reactive-resume/reactive-resume) under MIT for structured career histories and printable profiles. Reuse only compatible, reviewed schema or presentation modules. Keep project credits, verified role, permission to display a clip and role-specific evidence separate. Ask contributors to identify their exact contribution and rights to show shared footage. A shared scene is not by itself evidence of theft.

Use [Uppy](https://github.com/transloadit/uppy) under MIT and its [Tus integration](https://uppy.io/docs/tus/) for resumable browser uploads. A compatible server, quarantine storage and processing are separate requirements. Restrict each upload session to its owner, purpose, size and expiry. Test a dropped mobile connection, a revoked project invite and two users sharing a device. Never put originals in a public gallery. A flagged clip stays unavailable while valid clips and the skill route remain usable.

### Reusable tests and project auditions

[Moodle](https://github.com/moodle/moodle) under GPL-3.0 supplies [quizzes](https://docs.moodle.org/en/Quiz_activity), [assignments](https://docs.moodle.org/en/Assignment_activity), [grading rubrics](https://docs.moodle.org/en/Rubrics) and [web services](https://docs.moodle.org/en/Web_services). Evaluate one isolated test bank before building a bespoke exam editor. Import only skill, rubric version, attempt reference, decision and feedback that the user is entitled to see. Use short-lived references to protected submissions instead of uploading private footage twice. Expert approval is required for a creative decision. A result for one project must never become a reusable credential automatically.

Pilot examples for standardization, subject to department review:

- Acting and direction use a sample scene. Assess interpretation, continuity and response to a second direction.
- Camera, grip, lighting and art teams explain a visual plan. Assess clarity, feasibility and collaboration across departments.
- Editing, sound, music, animation, VFX and colour teams work on licensed samples. Assess technical delivery, creative choices and a requested revision.
- Production, finance, distribution and support roles work through a schedule or reconciliation exercise. Assess missing dependencies, accuracy and escalation. Domain credentials still need their own verification.

Try a late expert decision after an application deadline. A provisional application remains on time, but an offer relying on that result must wait. Keep confidential tests inside the separate protected assessment room. Ordinary quiz software alone does not establish secure viewing.

### Offers and agreements

Evaluate [Documenso](https://github.com/documenso/documenso) for templates, recipients and signed documents. Its [self-hosting guide](https://docs.documenso.com/docs/self-hosting) places SSO and certain white-label features in the enterprise edition. [DocuSeal](https://github.com/docusealco/docuseal) is an alternative with AGPL-3.0 and additional terms. Compare both using the same synthetic agreement. Verify the signer, bind acceptance to one version of the terms, and reject stale callbacks. A changed offer must be distinguishable from an earlier acceptance. Preserve evidence of the version, original pay range and agreed amount separately from identity scans. Verify signing certificates, permissible delivery, fees and legal suitability for each agreement before live use. A test signature is not proof of compliance.

### Search and availability

Start with [PostgreSQL full-text search](https://www.postgresql.org/docs/current/textsearch.html) over permission-filtered profiles and openings. Filter before counts, snippets and suggestions. For later equipment and location holds, [range exclusion constraints](https://www.postgresql.org/docs/current/rangetypes.html) can prevent overlapping confirmed reservations for the same unit. Test two simultaneous approvals, cancellations and expired holds. A marketplace enquiry alone must not reserve inventory.

Only add [Meilisearch Community Edition](https://github.com/meilisearch/meilisearch) if measured relevance or latency warrants running a separate index. Verify the MIT versus enterprise boundaries. Test revocation and removal across cached queries. Never index raw identity documents, confidential scripts or private messages in public search.

## Expansion candidates, kept outside the initial installation

### Production coordination and visual dashboards

Compare [OpenProject](https://github.com/opf/openproject) under GPL-3.0 and its [API](https://www.openproject.org/docs/api/) for general work packages, dependencies and schedules against [Kitsu](https://github.com/cgwire/kitsu) and its [Zou API](https://github.com/cgwire/zou), both AGPL-3.0, for animation and VFX production. Test one scene, two shots and a rejected review that returns a shot for revision. Select a single authoritative task system for each production. Avoid replicating a full production suite merely to display the first assignment.

[React Flow](https://github.com/xyflow/xyflow) under MIT can display an authorized project graph if using React. Connect department, person, scene, asset, task and approved expense records by stable ID. Selecting a node fetches current authorized details. Omit inaccessible edges and totals. Offer an equivalent accessible list. Check that hiding a budget does not reveal it through labels, tooltips or exports.

### Budgets, claims and attendance

Evaluate [ERPNext](https://github.com/frappe/erpnext) under GPL-3.0 for [budget controls](https://docs.frappe.io/erpnext/budget), with Frappe HR for [expense approvals](https://docs.frappe.io/hr/expense-claim) and [location-aware check-ins](https://docs.frappe.io/hr/employee-checkin). First test a receipt, duplicate claim, departmental approval, correction and budget variance. Prohibit self-approval. Keep payment execution outside the pilot. Distinguish production accounting from the separate introductions-only marketplace.

Test missed punches, absent GPS, remote editing, time-zone changes and appeals. Record corrections with reasons. A device location cannot establish who performed work. Require a separate decision on necessity, consent, retention and alternatives before introducing selfies or location checks for workers.

### Communication, public questions and protected reporting

For initial enquiries, link a controlled conversation to an application or listing. Use explicit permission for releasing contact details. For broader community chat, investigate [Element’s Synapse](https://github.com/element-hq/synapse), which offers AGPL and commercial licensing. The [older Matrix repository](https://github.com/matrix-org/synapse) is archived. Test room membership changes, notifications and file access. Decide whether administrators can read content before promising end-to-end encryption. Keep restricted assets in MAN-FUND and send only access-checked links.

[Discourse](https://github.com/discourse/discourse) under GPL-2.0 with [Solved](https://meta.discourse.org/t/discourse-solved/30155) can support moderated questions and accepted responses. Verify voting, ranking and appeals separately. Use a different reporting channel for sensitive disclosures. [GlobaLeaks](https://github.com/globaleaks/globaleaks-whistleblowing-software) uses AGPL-3.0 with additional terms. Test that a complaint against an administrator cannot appear in their queue or routine reports. Protect reporter identities from ordinary analytics and assess anonymity independently.

### Events and ticketing

Evaluate [pretix](https://github.com/pretix/pretix) and its [REST API](https://docs.pretix.eu/dev/api/index.html) for reservations, attendee handling and check-in. Its repository has mixed licensing, predominantly AGPL-3.0 with additional terms. Pin published stable documentation for integration. Trial a free screening with capacity limits, cancellations and a duplicate check-in. Payment processing, refunds, ticket taxes, paid plug-ins, email and live hosting need separate checks. An RSVP pilot does not demonstrate a paid box office.

## Adoption and handover gate

1. Record the exact upstream release, immutable commit, file paths, dependencies, maintainer activity, unresolved vulnerabilities, update policy, licence texts and attribution. Reject unlicensed copies and abandoned forks. This shortlist does not approve a particular release.
2. Keep MIT notices. Review [GPL distribution conditions](https://choosealicense.com/licenses/gpl-3.0/) and [AGPL section 13](https://choosealicense.com/licenses/agpl-3.0/) before modifying or distributing components. For a modified AGPL program, plan how network users will receive the corresponding source offer. A separate process helps updates and isolation but does not independently determine licence obligations.
3. Run one candidate at a time with synthetic users. Measure idle and peak memory, storage growth, restore time, setup effort, outbound dependencies and which operations require a paid edition. Test access revocation, failed service calls, duplicate events and export to an open format.
4. Keep, replace or reject each candidate against evidence. Record the reason, owner, fallback, upgrade and rollback instructions. Do not expose production data to a trial service or assume that an open-source licence covers hosting, support or third-party data.


# Revised 24-week scenario
No calendar commitment is assumed. These pairs of weeks compare team milestones with a proposed order. Remain on an incomplete dependency until its exit tests pass. A delayed gate moves the milestone.
| Weeks | Team milestone | Recommended scope |
|---|---|---|
| 1–2 | Scope and architecture freeze; repo docs and test design | B01 • Review feasibility, first role journey and identity boundaries. Record a budget and security owner. |
| 3–4 | Backend scaffolding, local infrastructure, OpenAPI, CI | B02 • Prove a thin web-to-database slice, generated contract and isolated worker. |
| 5–6 | OIDC integration, consent, group policy, audit | B03 • Add contact proof, role separation, audit, assigned review and recovery tests. |
| 7–8 | User profiles, personas, portfolio, verification tier metadata | B04 • Complete a newcomer profile with a flagged item and clean alternative. |
| 9–10 | Opportunities, search, moderation and posting | B05 • Verify a film project and publish the first role. Exercise secure and ordinary assessments. |
| 11–12 | Application/hiring backend, outbox and notifications | B06 • Complete one provisional application, expert decision, shortlist and Vault setup. |
| 13–14 | Next.js web onboarding/profile/opportunities | B07 • Issue, revise, accept and retry a single offer without duplicate engagement. |
| 15–16 | Complete web beta hiring loop; trust/admin | B07 • Implement all steps, pending cases, extension, escalation and role-limited work. |
| 17–18 | Flutter Android common login, profile, discovery and applications | B07 • Test real phone layouts, interrupted flows and protected client compatibility before Flutter. |
| 19–20 | Studio Vault Lite: project membership, document quarantine/watermarked preview, audit | B07–08 • Complete isolated rendering, watermark and revocation checks. Withdraw unsupported actions. |
| 21–22 | Credits, resource enquiry/availability; minimal community/free RSVP only if capacity | B08 • Prioritize appeals, restore, privacy, load and cost. Hold credits, resources and public community. |
| 23–24 | Load/security/privacy hardening, restore drill, documentation, private beta and investor demo | B08–09 • Demonstrate synthetic readiness and seek separate live sign-off. Roll unfinished work forward. |
## Demonstration script
Use a clearly labeled fictional production. Introduce a new editor, apply provisionally, let an expert qualify the submission and show the owner’s failed issue attempt before creating a Vault. Create the workspace and complete the simulated identity gate. Negotiate outside the range and accept the current version. Show a blocked agreement, an owner extension and then the first task. Revoke preview access and show a subsequent denial. End with a report, an officer access expiry and a restore result. Keep seeded figures separate from real pilot counts.

# Release tests and measurement
T01–T14 are cross-module tests from the earlier plan. The 200 work cards add item-level checks. Each is a proposed proof. TESTS.csv starts with no passes. A late module tested for absence remains deferred.


Use synthetic identities before any real-user trial. Capture fixture ID, input, expected outcome, actual result, app and dependency versions, tester, time and sanitized evidence. A failed test returns to the owning stage. Mark blocked capabilities explicitly.

| Test | Scenario | Required observation |
|---|---|---|
| T01 | Google link, duplicate username race, recovery and expired MFA session during a draft | One normalized handle wins. Restore correct draft after reauthentication. Different account receives no draft. |
| T02 | New filmmaker with no proof, valid private evidence, impersonated studio | First and third cannot publish. Valid owner publishes without a Vault. Evidence and private budget remain private. |
| T03 | Failed proof with appeal just before seven days, successful check and restored backup | Preserve active case only while needed. Confirm successful originals unavailable and no restored access. Simulated proof fails in live mode. |
| T04 | Same clip from two collaborators, one flagged item and independent assessment | Isolate the item and retain eligibility through a different valid route. Review actual contribution. |
| T05 | Expert late, ordinary audition and secured audition | Provisional application keeps timestamp. Qualification needed before offer. Restricted material stays blocked without lockdown. Room grants no Vault permission. |
| T06 | Upload interruption, malformed media, oversized input, offline scanner and revoked viewer | Resume only owned chunks. Unsafe files stay quarantined. Two marked previews differ. Revoked sessions receive no subsequent chunks. |
| T07 | Hidden contact, blocked account, stale index, revoked project group and delayed notification | Search, exports, counts, cached cards, messages and notification links obey current permissions. |
| T08 | Below-range negotiation, missing Vault, expired ID, concurrent offer edits | Show original and negotiated figures. Missing checks prevent issue. Stale acceptance fails. Retry produces one engagement. |
| T09 | Candidate refuses consent, misses deadline, then receives extension | No automatic cancellation or protected access. Owner chooses extend, close or escalate. Resume from last valid step. |
| T10 | Phone and desktop onboarding and concurrent project membership | All eight steps work on supported browsers. Initial assignment appears only in its project. Full controls require approved lockdown. |
| T11 | Support tries to read ID, officer grant expires, whistleblower reports a moderator | Deny and audit excess access. Exclude accused reviewer. Never place sensitive evidence in ordinary logs. |
| T12 | Outbox replay, offline SMTP, restored database and old client | No duplicate notification or offer. Queue recovers. Prior client reads supported fields and evidence deletion stays effective. |
| T13 | Two deployments, first under pilot load, second with ten times the records | Report p50 and p95 latency, errors, CPU, memory, database waits and backlog. Do not claim support for thousands from a local run. |
| T14 | Count five completed productions among eight, then replay one and add a pending ninth | Score remains 5/8 on replay and becomes 5/9 with a ninth enrolled production. Exclude mock actions. |

## Deployment, recovery and scale

**Staging first.** Build one immutable artifact. Run dependency, licence and secret scans, unit, authorization, integration and end-to-end tests. Deploy to isolated staging with synthetic data. Test the previous client against an additive migration. Back up and restore before data changes. Promote the same digest after review. If checks fail, stop new writes for the affected module, roll back compatible application code and reconcile the outbox. Use a forward repair when reverting a schema would lose accepted offers.

**Controlled live environment.** Separate private data services from public HTTPS ingress. Rotate scoped credentials and remove debug routes. Alert on cross-project denials, unusual evidence access, delivery failures, processor backlog, storage growth, appeal expiry and billing. Route urgent incidents to the founder and designated responder. Revoke affected sessions, preserve minimal evidence, follow the trust chapter’s notification review and verify recovery.


## Capacity and budget
Use 100 test accounts and five productions, then 300 accounts and 10, 20 and 30 simultaneous text sessions. Simulate fewer than 2,000 daily calls separately from a peak burst. Measure warm in-region p95 below 500 ms for ordinary reads and 800 ms for writes, fewer than 1% unexpected errors and median core-route usability below three seconds on a representative mid-range phone. Treat cold starts, uploads and third-party latency separately. These team-oriented targets replace the earlier looser p95 goals. Record dataset size, duration, hardware, cache state and sample count. Repeat with ten times the records before any scale claim.
**Storage arithmetic.** At 300 accounts and 5 MB each, images alone can consume 1.5 GB, exceeding the team’s 1 GB photo estimate. Add 5 GB protected examples, one derivative per example and the total can reach 11.5 GB before backups. Set both account and aggregate caps. Alert at 50%, 75% and 90%. Pause optional uploads first. Price replicas, recovery, network, identity retries and staff time. Check [R2 metering](https://developers.cloudflare.com/r2/pricing/) and [Supabase plan details](https://supabase.com/pricing) at selection. No free service is assumed to run all compute and storage.
**Cost worksheet.** Monthly cash = fixed vendor commitments + delivered challenges × unit price + proof attempts × provider price + storage and request usage above allowances + delivery and support costs. Track volunteer hours separately. If a required live route exceeds ₹0, pause that live route for a funding decision. Keep the local journey functional with labeled simulators.
**Recovery drill.** Measure loss of committed records since a recoverable point and elapsed time to verified service restoration. Team planning limits are 24 hours each, subject to explicit review. Verify acceptance and deletion invariants, restore a queued event twice and block outgoing mail until deduplication is proved. Record incident owner and notification review.
## Evidence by discipline
| Suite | Scenario from team | Evidence requested |
|---|---|---|
| Unit/domain | Invalid workflow transitions, idempotency, badge rules, hold conflicts | Vitest/Jest • every code PR |
| Authorization | Cross-project file ID, revoked grants, expired token, group privilege escalation | API integration • every protected route |
| Database | FK/unique/partial indexes, rollback/forward fix, concurrent transactions | Testcontainers PostgreSQL • data PR |
| Contract | OpenAPI response/error and generated TypeScript/Dart compatibility | OpenAPI lint/diff • every API PR |
| Web E2E | Login/resume, onboarding, post, apply, offer, credit, report | Playwright • milestone |
| Android | Token expiry, poor network, process death, draft recovery, accessibility | Flutter integration_test + device matrix |
| Media | Fake MIME, oversized file, malicious payload detection, quarantine, watermark identity, revoked access | Isolated test fixtures • release |
| Security | XSS, CSRF, injection, SSRF-safe URL handling, enumeration, abuse/rate limits | OWASP ZAP baseline and manual review |
| Concurrency | Two users hold same resource, concurrent offer edits, retry duplicate submission | Parallel integration/load tests |
| Resilience | DB timeout, notification failure, scan failure, worker replay, backup restore | Fault injection • prebeta |
| Accessibility | Focus sequence, contrast, labels, semantics, reduced motion | axe-core plus manual assistive tests |
| Localization | English/Telugu/Hindi length, fonts, dates, UTC, Unicode search | i18n snapshots/manual samples |
| Moderation | Report, temporary hide, reviewer decision, audit, appeal and redaction | API+E2E |
| Privacy | Consent withdrawal, contact hiding, deletion/export with lawful hold | E2E and privacy sign-off |
**References.** Map controls to [OWASP ASVS](https://github.com/OWASP/ASVS), user journeys to [WCAG 2.2](https://www.w3.org/TR/WCAG22/) and pipeline checks to [GitHub Actions secure use](https://docs.github.com/en/actions/reference/security/secure-use). Record the exact control version. Never certify compliance from automated checks alone.

# How the repositories were checked
**Scope.** The review covers all 22 rows at T054–075, which resolve to 23 tool choices, the earlier GitHub references, stack candidates and additional engineering tools. There are 67 path records. Some paths redirect or point to the same upstream. This is a source review on 17 December 2026. It makes no compatibility or security certification.
**What was observed.** GitHub repository metadata returned HTTP 200 for 57 requests, including one archived repository. Additional paths used public branch files. The metadata endpoint returned 403 on three further queries, including calcom/cal.com, OpenTelemetry JS and PostgreSQL. Their branch reads are recorded separately. Where a license file could not be fetched at a conventional path, the link points to the repository. Treat the license label as an initial signal. Check REUSE.csv for requested and resolved paths. A push date includes branch activity and cannot establish supported releases.
**Reading the decisions.** Use means preferred component for the local plan. Trial requires a narrow experiment. Compare and Reserve identify alternatives. Study means examine the workflow without copying implementation. Later defers integration. Avoid excludes the candidate from this release. Every package still needs a selected version, release history, advisory review and integration test. No repository was installed, vendored or executed as part of this audit.
## Before importing code
1. Compare two candidates where practical against doing the smallest custom implementation. Record the avoided work, new operational cost, match to permissions, export path and failure behavior. Prefer a small library or a documented interface over a fork with its own user database.
2. Pin the exact release, commit and integrity digest. Inspect the applicable subtree, transitive dependencies, generated runtime code, assets and model weights. Record attribution, source and redistribution conditions. A portfolio label cannot change upstream terms. Preserve required notices. If unclear, restrict to study or obtain a suitable grant.
3. Check recent security notices and supported versions, owner responsiveness and build reproducibility. Build a software bill of materials. Measure cold start, resident memory, CPU, storage and recovery on the target machine. Retest rollback without the dependency.
4. Keep local design ownership over three rules that generic tools cannot decide for MAN-FUND. These are application eligibility, final offer authority and the evidence required for protected membership. Write adapters for everything else where feasible.

# Repository decisions  /  01–04
## R01   keycloak/keycloak  /  Trial
**Apache-2.0**  •  API 200 • push 2026-12-17  •  T054
Run a local realm for code flow, verified contacts and MFA. Measure cold start and memory. Prove logout, rotation and recovery. Keep identity document checks separate.
[Upstream](https://github.com/keycloak/keycloak/blob/main/README.md)   /   [license](https://github.com/keycloak/keycloak/blob/main/LICENSE.txt)   •   branch main
## R02   zitadel/zitadel  /  Compare
**AGPL-3.0**  •  API 200 • push 2026-12-17  •  T055
Run the same issuer and MFA tests as Keycloak. Compare hosted processing location, tenant export, self-host effort and applicable component terms. No second issuer by default.
[Upstream](https://github.com/zitadel/zitadel/blob/main/README.md)   /   [license](https://github.com/zitadel/zitadel/blob/main/LICENSE)   •   branch main
## R03   supertokens/supertokens-core  /  Compare
**Apache-2.0 outside exceptions and ee**  •  API 200 • push 2026-12-17  •  T056
Test session recovery and account linking against the external issuer contract. Check whether selected functionality needs enterprise code or an additional identity provider.
[Upstream](https://github.com/supertokens/supertokens-core/blob/master/README.md)   /   [license](https://github.com/supertokens/supertokens-core/blob/master/LICENSE.md)   •   branch master
## R04   NodeBB/NodeBB  /  Later
**GPL-3.0**  •  API 200 • push 2026-12-17  •  T057
A separate forum can reuse topics and moderation. Test SSO logout, bans and private category synchronization before connecting. Never use forum membership for Vault grants.
[Upstream](https://github.com/NodeBB/NodeBB/blob/master/README.md)   /   [license](https://github.com/NodeBB/NodeBB/blob/master/LICENSE)   •   branch master

# Repository decisions  /  05–08
## R05   discourse/discourse  /  Later
**GPL-2.0**  •  API 200 • push 2026-12-17  •  T058
Mature discussion workflows are useful if Q&A becomes a product. Measure staff burden, update cadence and memory against NodeBB before operating another application.
[Upstream](https://github.com/discourse/discourse/blob/main/README.md)   /   [license](https://github.com/discourse/discourse/blob/main/LICENSE.txt)   •   branch main
## R06   mastodon/mastodon  /  Avoid
**AGPL-3.0**  •  API 200 • push 2026-12-17  •  T059
Federated public distribution complicates withdrawal of media. Keep private recruitment and creator conversations local. Revisit only for expressly public opt-in posts.
[Upstream](https://github.com/mastodon/mastodon/blob/main/README.md)   /   [license](https://github.com/mastodon/mastodon/blob/main/LICENSE)   •   branch main
## R07   makeplane/plane  /  Study
**AGPL-3.0**  •  API 200 • push 2026-12-17  •  T060
Compare board permissions, assignments and issue dependencies. One first responsibility does not justify coupling the Vault to a complete project-management suite.
[Upstream](https://github.com/makeplane/plane/blob/preview/README.md)   /   [license](https://github.com/makeplane/plane/blob/preview/LICENSE.txt)   •   branch preview
## R08   ueberdosis/hocuspocus  /  Later
**MIT**  •  API 200 • push 2026-12-17  •  T061
Consider as a collaboration server only after concurrent script editing is requested. Prove immediate socket revocation and tenant-separated persistence.
[Upstream](https://github.com/ueberdosis/hocuspocus/blob/main/README.md)   /   [license](https://github.com/ueberdosis/hocuspocus/blob/main/LICENSE.md)   •   branch main

# Repository decisions  /  09–12
## R09   yjs/yjs  /  Later
**MIT text**  •  API 200 • push 2026-12-14  •  T062
Use document CRDTs only for concurrent text. Test offline merges across revoked grants. Keep offer versions and approvals transactional in PostgreSQL.
[Upstream](https://github.com/yjs/yjs/blob/main/README.md)   /   [license](https://github.com/yjs/yjs/blob/main/LICENSE)   •   branch main
## R10   calcom/cal.diy  /  Avoid
**MIT**  •  API 200 • push 2026-11-13  •  T063
The README recommends personal, non-production use. MIT does not establish deployment readiness. Start with scoped interview slots and user-chosen links.
[Upstream](https://github.com/calcom/cal.diy/blob/main/README.md)   /   [license](https://github.com/calcom/cal.diy/blob/main/LICENSE)   •   branch main
## R11   formbricks/formbricks  /  Later
**AGPL core / selected MIT packages / EE**  •  API 200 • push 2026-12-17  •  T064
Collect optional feedback outside recruitment. Review the specific SDK and enterprise directories, survey deletion and IP capture. Exclude identity and case data.
[Upstream](https://github.com/formbricks/formbricks/blob/main/README.md)   /   [license](https://github.com/formbricks/formbricks/blob/main/LICENSE)   •   branch main
## R12   chatwoot/chatwoot  /  Later
**MIT core / enterprise separate**  •  API 200 • push 2026-12-17  •  T065
A separate support inbox can handle generic questions. Send opaque case references only. Check enterprise-only features, export and staff deprovisioning.
[Upstream](https://github.com/chatwoot/chatwoot/blob/develop/README.md)   /   [license](https://github.com/chatwoot/chatwoot/blob/develop/LICENSE)   •   branch develop

# Repository decisions  /  13–16
## R13   meilisearch/meilisearch  /  Later
**MIT / BSL 1.1 EE / connector terms**  •  API 200 • push 2026-12-17  •  T066
Benchmark only after PostgreSQL misses a measured search target. Test stale ACL removal and select the exact edition, including connector terms.
[Upstream](https://github.com/meilisearch/meilisearch/blob/main/README.md)   /   [license](https://github.com/meilisearch/meilisearch/blob/main/LICENSE)   •   branch main
## R14   typesense/typesense  /  Later
**GPL-3.0**  •  API 200 • push 2026-12-14  •  T067
Compare typo tolerance and multilingual ranking on the same permission-filtered corpus. Budget reindexing and validate key scope across tenants.
[Upstream](https://github.com/typesense/typesense/blob/v31/README.md)   /   [license](https://github.com/typesense/typesense/blob/v31/LICENSE.txt)   •   branch v31
## R15   PostHog/posthog  /  Avoid
**MIT outside ee and exceptions**  •  API 200 • push 2026-12-15  •  T068
Skip session recording on hiring and evidence pages. First count allowlisted server events. Verify export, retention, SDK and hosting terms before reconsidering analytics.
[Upstream](https://github.com/PostHog/posthog/blob/master/README.md)   /   [license](https://github.com/PostHog/posthog/blob/master/LICENSE)   •   branch master
## R16   getsentry/sentry  /  Compare
**FSL 1.1 / Apache future grant**  •  API 200 • push 2026-12-17  •  T069
Evaluate a redacted error SDK independently from the server’s FSL terms. Force an upload failure and inspect the complete envelope before any external transmission.
[Upstream](https://github.com/getsentry/sentry/blob/master/README.md)   /   [license](https://github.com/getsentry/sentry/blob/master/LICENSE.md)   •   branch master

# Repository decisions  /  17–20
## R17   FFmpeg/FFmpeg  /  Trial
**LGPL or GPL depending on build**  •  API 200 • push 2026-12-17  •  T070
Use an isolated binary only for approved short previews. Inventory build configuration, linked codecs and patents separately. Bound time, memory and duration before enabling.
[Upstream](https://github.com/FFmpeg/FFmpeg/blob/master/README.md)   /   [license](https://github.com/FFmpeg/FFmpeg/blob/master/LICENSE.md)   •   branch master
## R18   lovell/sharp  /  Trial
**Apache-2.0**  •  API 200 • push 2026-12-17  •  T071
Use for image normalization, EXIF removal and visible compositing. Test corrupted inputs, orientation and pixel limits. Inventory libvips and native binaries.
[Upstream](https://github.com/lovell/sharp/blob/main/README.md)   /   [license](https://github.com/lovell/sharp/blob/main/LICENSE)   •   branch main
## R19   Cisco-Talos/clamav  /  Trial
**GPL-2.0**  •  API 200 • push 2026-12-16  •  T072
Scan in quarantine with updated signatures and resource limits. Test stale signatures and outage as pending states. Check signature distribution and resource usage.
[Upstream](https://github.com/Cisco-Talos/clamav/blob/main/README.md)   /   [license](https://github.com/Cisco-Talos/clamav/blob/main/COPYING.txt)   •   branch main
## R20   mozilla/pdf.js  /  Trial
**Apache-2.0**  •  API 200 • push 2026-12-16  •  T073
Render approved derivatives only. The viewer cannot prevent retrieval of bytes it receives. Test keyboard reading and revocation between server-rendered pages.
[Upstream](https://github.com/mozilla/pdf.js/blob/master/README.md)   /   [license](https://github.com/mozilla/pdf.js/blob/master/LICENSE)   •   branch master

# Repository decisions  /  21–24
## R21   OpenAPITools/openapi-generator  /  Trial
**Apache-2.0**  •  API 200 • push 2026-12-17  •  T074
Generate TypeScript first. Pin generator, templates and runtime libraries. Compile a fixture with UTC dates, optional fields, unknown enums and problem responses before Flutter.
[Upstream](https://github.com/OpenAPITools/openapi-generator/blob/master/README.md)   /   [license](https://github.com/OpenAPITools/openapi-generator/blob/master/LICENSE)   •   branch master
## R22   microsoft/playwright  /  Use
**Apache-2.0**  •  API 200 • push 2026-12-17  •  T075
Automate phone viewport and desktop role journeys with independent browser contexts. Disable sensitive traces and validate actual mobile hardware separately.
[Upstream](https://github.com/microsoft/playwright/blob/main/README.md)   /   [license](https://github.com/microsoft/playwright/blob/main/LICENSE)   •   branch main
## R23   testcontainers/testcontainers-node  /  Use
**MIT**  •  API 200 • push 2026-12-16  •  T075
Use disposable PostgreSQL to test migrations, RLS and two simultaneous writers. Confirm compatible container engine and CI resources. Never substitute SQLite for these tests.
[Upstream](https://github.com/testcontainers/testcontainers-node/blob/main/README.md)   /   [license](https://github.com/testcontainers/testcontainers-node/blob/main/LICENSE)   •   branch main
## R24   nestjs/nest  /  Use
**MIT**  •  API 200 • push 2026-12-17  •  stack / earlier study
Adopt modules, dependency injection and thin controllers. Enforce policy inside application services so a queue handler cannot bypass an HTTP guard.
[Upstream](https://github.com/nestjs/nest/blob/master/Readme.md)   /   [license](https://github.com/nestjs/nest/blob/master/LICENSE)   •   branch master

# Repository decisions  /  25–28
## R25   prisma/orm  /  Trial
**Apache-2.0**  •  API 200 • push 2026-12-17  •  stack / earlier study
The requested prisma/prisma path resolved to prisma/orm. Prove scoped transactions, migration replay and custom SQL against the chosen supported version before adoption.
[Upstream](https://github.com/prisma/orm/blob/main/README.md)   /   [license](https://github.com/prisma/orm/blob/main/LICENSE)   •   requested prisma/prisma
## R26   vercel/next.js  /  Use
**MIT**  •  API 200 • push 2026-12-17  •  stack / earlier study
Render public opportunities and responsive forms. Keep authorized responses private with explicit cache controls. Test sign-out and account switching against reused routes.
[Upstream](https://github.com/vercel/next.js)   /   [repository](https://github.com/vercel/next.js)   •   branch canary
## R27   flutter/flutter  /  Later
**BSD-3-Clause**  •  API 200 • push 2026-12-17  •  stack / earlier study
Build Android only after the web journey passes. Generate a Dart client and verify secure token handling, process death and poor connectivity. A native UI alone cannot prove lockdown.
[Upstream](https://github.com/flutter/flutter/blob/master/README.md)   /   [license](https://github.com/flutter/flutter/blob/master/LICENSE)   •   branch master
## R28   floci-io/floci  /  Trial
**MIT**  •  API 200 • push 2026-12-17  •  stack / earlier study
Local object-storage substitute. Compare upload, header, expiry and multipart semantics with target storage on synthetic fixtures. Keep cloud credentials out of the emulator.
[Upstream](https://github.com/floci-io/floci/blob/main/README.md)   /   [license](https://github.com/floci-io/floci/blob/main/LICENSE)   •   branch main

# Repository decisions  /  29–32
## R29   transloadit/uppy  /  Trial
**MIT**  •  API 200 • push 2026-12-17  •  stack / earlier study
Resume interrupted portfolio uploads with a minimal browser package. Constrain endpoints and sizes. Do not persist identity images locally or assume the client validates content.
[Upstream](https://github.com/transloadit/uppy/blob/main/README.md)   /   [license](https://github.com/transloadit/uppy/blob/main/LICENSE)   •   branch main
## R30   frappe/hrms  /  Study
**GPL-3.0**  •  API 200 • push 2026-12-17  •  stack / earlier study
Borrow the interview-round concept. Compare a configured HRMS against the requirement for one applicant across unrelated studios. Avoid a second employee directory.
[Upstream](https://github.com/frappe/hrms/blob/develop/README.md)   /   [repository](https://github.com/frappe/hrms)   •   branch develop
## R31   moodle/moodle  /  Study
**GPL-3.0**  •  API 200 • push 2026-12-15  •  stack / earlier study
Useful question-bank and rubric model. Compare a separate standardized testing service with a small attempt adapter. Require an assigned expert and an independent appeal.
[Upstream](https://github.com/moodle/moodle/blob/main/README.md)   /   [license](https://github.com/moodle/moodle/blob/main/COPYING.txt)   •   branch main
## R32   documenso/documenso  /  Later
**AGPL-3.0**  •  API 200 • push 2026-12-17  •  stack / earlier study
Evaluate for agreements after the signature standard is chosen. Prove signer order, exact revision evidence, deletion and callback retries. E-signing validity needs local review.
[Upstream](https://github.com/documenso/documenso/blob/main/README.md)   /   [license](https://github.com/documenso/documenso/blob/main/LICENSE)   •   branch main

# Repository decisions  /  33–36
## R33   SafeExamBrowser/seb-win-refactoring  /  Trial
**MPL-2.0**  •  API 200 • push 2026-12-16  •  stack / earlier study
Test an unmodified Windows client with harmless material and server verification. Do not claim Android coverage. Test rejected configurations, expiry and accessible alternatives.
[Upstream](https://github.com/SafeExamBrowser/seb-win-refactoring/blob/master/README.md)   /   [license](https://github.com/SafeExamBrowser/seb-win-refactoring/blob/master/LICENSE.txt)   •   branch master
## R34   pretix/pretix  /  Later
**AGPL-3.0 with additional terms**  •  API 200 • push 2026-12-17  •  stack / earlier study
Free-event operations could eventually justify a stand-alone event service. Check additional license terms and plugins. A simple RSVP needs no checkout infrastructure.
[Upstream](https://github.com/pretix/pretix/blob/master/README.rst)   /   [license](https://github.com/pretix/pretix/blob/master/LICENSE)   •   branch master
## R35   cgwire/kitsu  /  Study
**AGPL-3.0**  •  API 200 • push 2026-12-17  •  stack / earlier study
Study production asset and shot status workflows. Keep the first assignment inside the existing project boundary. Measure role synchronization before considering deployment.
[Upstream](https://github.com/cgwire/kitsu/blob/main/README.md)   /   [license](https://github.com/cgwire/kitsu/blob/main/LICENSE)   •   branch main
## R36   element-hq/synapse  /  Later
**AGPL-3.0**  •  API 200 • push 2026-12-17  •  stack / earlier study
Use this maintained-line candidate for a future messaging study. Check retention, moderation and external federation. Keep confidential production content out of chat.
[Upstream](https://github.com/element-hq/synapse/blob/develop/README.rst)   /   [repository](https://github.com/element-hq/synapse)   •   branch develop

# Repository decisions  /  37–40
## R37   axllent/mailpit  /  Use
**MIT**  •  API 200 • push 2026-12-16  •  stack / earlier study
Capture local invitations and reset messages. Bind to loopback, disable relaying and clear fixtures. Demonstrate that test mail cannot reach a real address.
[Upstream](https://github.com/axllent/mailpit/blob/develop/README.md)   /   [license](https://github.com/axllent/mailpit/blob/develop/LICENSE)   •   branch develop
## R38   django/django  /  Reserve
**BSD-3-Clause**  •  API 200 • push 2026-12-16  •  stack / earlier study
Strong fallback for a Python-maintained application with built-in admin. Preserve the relational contract. Avoid operating Django and Nest for the same hiring transaction.
[Upstream](https://github.com/django/django/blob/main/README.rst)   /   [license](https://github.com/django/django/blob/main/LICENSE)   •   branch main
## R39   reactive-resume/reactive-resume  /  Study
**MIT**  •  API 200 • push 2026-12-17  •  stack / earlier study
Compare portfolio section ordering and resume generation. Exclude private fields from exports and avoid adopting another profile database or rendering service.
[Upstream](https://github.com/reactive-resume/reactive-resume/blob/main/README.md)   /   [license](https://github.com/reactive-resume/reactive-resume/blob/main/LICENSE)   •   branch main
## R40   statelyai/xstate  /  Compare
**MIT**  •  API 200 • push 2026-12-17  •  stack / earlier study
Model complex UI transitions if a typed reducer becomes hard to test. Server-side guards remain authoritative. Compare invalid-transition coverage and bundle cost.
[Upstream](https://github.com/statelyai/xstate/blob/next/README.md)   /   [license](https://github.com/statelyai/xstate/blob/next/LICENSE)   •   branch next

# Repository decisions  /  41–44
## R41   docusealco/docuseal  /  Later
**AGPL-3.0**  •  API 200 • push 2026-12-14  •  stack / earlier study
Compare with Documenso on signer evidence, data location, retention, export and webhook semantics. Keep synthetic acceptance receipts distinct from legal signature evidence.
[Upstream](https://github.com/docusealco/docuseal/blob/master/README.md)   /   [license](https://github.com/docusealco/docuseal/blob/master/LICENSE)   •   branch master
## R42   pgvector/pgvector  /  Later
**PostgreSQL text**  •  API 200 • push 2026-12-16  •  stack / earlier study
Require a measurable relevance gain over text search. Revoke embeddings with their source and test filtering before retrieval. No semantic applicant ranking in the pilot.
[Upstream](https://github.com/pgvector/pgvector/blob/master/README.md)   /   [license](https://github.com/pgvector/pgvector/blob/master/LICENSE)   •   branch master
## R43   opf/openproject  /  Study
**GPL-3.0**  •  API 200 • push 2026-12-17  •  stack / earlier study
Use milestone and predecessor behavior as examples. A second project suite adds account and permission reconciliation. Test cross-project isolation before any integration.
[Upstream](https://github.com/opf/openproject/blob/dev/README.md)   /   [license](https://github.com/opf/openproject/blob/dev/LICENSE)   •   branch dev
## R44   cgwire/zou  /  Study
**AGPL-3.0**  •  API 200 • push 2026-12-17  •  stack / earlier study
Kitsu’s backend illustrates production entities and API boundaries. Do not import a second source of project membership. Assess field mapping using synthetic shots.
[Upstream](https://github.com/cgwire/zou/blob/main/README.rst)   /   [license](https://github.com/cgwire/zou/blob/main/LICENSE)   •   branch main

# Repository decisions  /  45–48
## R45   xyflow/xyflow  /  Later
**MIT**  •  API 200 • push 2026-12-17  •  stack / earlier study
Use graph components for dependency visualization if needed. Build a keyboard-readable list first. Confirm graph edges never expose hidden records or paid examples.
[Upstream](https://github.com/xyflow/xyflow/blob/main/README.md)   /   [license](https://github.com/xyflow/xyflow/blob/main/LICENSE)   •   branch main
## R46   frappe/erpnext  /  Study
**GPL-3.0**  •  API 200 • push 2026-12-17  •  stack / earlier study
Compare claims and multi-step approval flows. Avoid adopting a general ledger for a nonfinancial pilot. Do not enable invoices or payment facilities.
[Upstream](https://github.com/frappe/erpnext/blob/develop/README.md)   /   [repository](https://github.com/frappe/erpnext)   •   branch develop
## R47   globaleaks/globaleaks-whistleblowing-software  /  Study
**AGPL-3.0**  •  API 200 • push 2026-12-17  •  stack / earlier study
Evaluate an independent reporting service with trained operators. Test anonymous follow-up, metadata protection and reviewer independence before making confidentiality claims.
[Upstream](https://github.com/globaleaks/globaleaks-whistleblowing-software/blob/stable/README.md)   /   [license](https://github.com/globaleaks/globaleaks-whistleblowing-software/blob/stable/LICENSE)   •   branch stable
## R48   osclass-classifieds/Osclass  /  Study
**Apache-2.0**  •  API 200 • push 2026-11-04  •  stack / earlier study
Study classified listing lifecycle. Investigate maintenance, plugins and ownership separately. Generic ads lack the required production authority and interval protections.
[Upstream](https://github.com/osclass-classifieds/Osclass/blob/main/README.md)   /   [license](https://github.com/osclass-classifieds/Osclass/blob/main/LICENSE)   •   requested osclass-classifieds/osclass

# Repository decisions  /  49–52
## R49   sharetribe/sharetribe  /  Avoid
**Sharetribe Community Public Licence**  •  API 200 • push 2026-11-26  •  stack / earlier study
Custom community terms and marketplace assumptions make this a poor source for a direct fork. Keep enquiries, consent and holds inside the existing application.
[Upstream](https://github.com/sharetribe/sharetribe/blob/master/README.md)   /   [license](https://github.com/sharetribe/sharetribe/blob/master/LICENSE)   •   branch master
## R50   ggml-org/llama.cpp  /  Later
**MIT**  •  API 200 • push 2026-12-17  •  stack / earlier study
Local inference may assist feedback drafting after model-license review. Benchmark on synthetic answers and hardware. Forbid automatic selection and sending evidence to a model.
[Upstream](https://github.com/ggml-org/llama.cpp/blob/master/README.md)   /   [license](https://github.com/ggml-org/llama.cpp/blob/master/LICENSE)   •   branch master
## R51   infinitered/nsfwjs  /  Avoid
**MIT**  •  API 200 • push 2026-10-29  •  stack / earlier study
A general image classifier cannot decide context or authorship. If tested later, measure false positives on permitted film samples and retain human review.
[Upstream](https://github.com/infinitered/nsfwjs/blob/master/README.md)   /   [license](https://github.com/infinitered/nsfwjs/blob/master/LICENSE)   •   branch master
## R52   celery/celery  /  Reserve
**BSD-style text**  •  API 200 • push 2026-12-14  •  stack / earlier study
Python task runner belongs with the Django fallback. A transactional outbox keeps the current queue small. Revisit when measured backlog requires dedicated processing.
[Upstream](https://github.com/celery/celery/blob/main/README.rst)   /   [license](https://github.com/celery/celery/blob/main/LICENSE)   •   branch main

# Repository decisions  /  53–56
## R53   valkey-io/valkey  /  Later
**BSD-3-Clause**  •  API 200 • push 2026-12-17  •  stack / earlier study
Consider for ephemeral limits or cache only once multiple instances require coordination. Simulate key loss. No permission grant or offer may depend on cache survival.
[Upstream](https://github.com/valkey-io/valkey/blob/unstable/README.md)   /   [license](https://github.com/valkey-io/valkey/blob/unstable/COPYING)   •   branch unstable
## R54   bigskysoftware/htmx  /  Reserve
**Zero-Clause BSD**  •  API 200 • push 2026-12-05  •  stack / earlier study
Useful for a server-rendered Python fallback. Combining two page state mechanisms adds avoidable form and navigation complexity in the recommended web stack.
[Upstream](https://github.com/bigskysoftware/htmx/blob/master/README.md)   /   [license](https://github.com/bigskysoftware/htmx/blob/master/LICENSE)   •   branch master
## R55   encode/django-rest-framework  /  Reserve
**BSD-style text**  •  API 200 • push 2026-12-17  •  stack / earlier study
Use only if the Python API is selected. Compare serialized error contracts, object permissions and OpenAPI compatibility before replacing the TypeScript service.
[Upstream](https://github.com/encode/django-rest-framework/blob/main/README.md)   /   [license](https://github.com/encode/django-rest-framework/blob/main/LICENSE.md)   •   branch main
## R56   frappe/frappe  /  Study
**MIT**  •  API 200 • push 2026-12-17  •  stack / earlier study
Frappe’s framework terms differ from HRMS and ERPNext. Evaluate workflow metadata without assuming the same reuse rights across applications.
[Upstream](https://github.com/frappe/frappe/blob/develop/README.md)   /   [license](https://github.com/frappe/frappe/blob/develop/LICENSE)   •   branch develop

# Repository decisions  /  57–60
## R57   matrix-org/synapse  /  Avoid
**Apache-2.0**  •  archived  •  stack / earlier study
Archived 26 April 2024. Keep for historical comparison only. Evaluate element-hq/synapse if independent messaging becomes necessary.
[Upstream](https://github.com/matrix-org/synapse/blob/develop/README.rst)   /   [license](https://github.com/matrix-org/synapse/blob/develop/LICENSE)   •   branch develop
## R58   calcom/cal.com  /  Avoid
**MIT at legacy path**  •  raw file check only  •  additional check
This legacy raw path returned the Cal.diy warning as well. Do not count it as an independent production scheduler. Verify hosted product terms separately.
[Upstream](https://github.com/calcom/cal.com/blob/main/README.md)   /   [license](https://github.com/calcom/cal.com/blob/main/LICENSE)   •   branch main
## R59   open-telemetry/opentelemetry-js  /  Trial
**Apache-2.0**  •  raw file check only  •  additional check
Use narrowly scoped tracing across API and outbox. Start with local export and inspect attributes for private labels, authorization headers and signed URLs.
[Upstream](https://github.com/open-telemetry/opentelemetry-js/blob/main/README.md)   /   [license](https://github.com/open-telemetry/opentelemetry-js/blob/main/LICENSE)   •   branch main
## R60   postgres/postgres  /  Use
**PostgreSQL project license**  •  raw file check only  •  additional check
Primary relational store. Prove constraints, backup restoration, runtime-role isolation, trigram search and pool reuse using the same major version in CI and local tests.
[Upstream](https://github.com/postgres/postgres/blob/master/README.md)   /   [license](https://www.postgresql.org/about/licence/)   •   branch master

# Repository decisions  /  61–64
## R61   apache/pdfbox  /  Compare
**Apache-2.0**  •  raw file check only  •  additional check
Consider a server-side PDF renderer for marked derivatives if the Java worker footprint is justified. Compare page fidelity and memory with a raster pipeline.
[Upstream](https://github.com/apache/pdfbox/blob/trunk/README.md)   /   [license](https://github.com/apache/pdfbox/blob/trunk/LICENSE.txt)   •   branch trunk
## R62   dequelabs/axe-core  /  Use
**MPL-2.0**  •  raw file check only  •  additional check
Automate accessibility checks on forms, dialogs and error states. Pair them with keyboard and assistive technology sessions on real devices.
[Upstream](https://github.com/dequelabs/axe-core/blob/develop/README.md)   /   [license](https://github.com/dequelabs/axe-core/blob/develop/LICENSE)   •   branch develop
## R63   zaproxy/zaproxy  /  Trial
**Apache-2.0**  •  raw file check only  •  additional check
Use passive baseline checks on the authorized synthetic local environment only. Manually verify object permissions and recovery. Record exclusions and false positives.
[Upstream](https://github.com/zaproxy/zaproxy/blob/main/README.md)   /   [license](https://github.com/zaproxy/zaproxy/blob/main/LICENSE)   •   branch main
## R64   vitest-dev/vitest  /  Use
**MIT**  •  raw file check only  •  additional check
Prefer one TypeScript test runner for domain and component checks. Prove dependency injection fixtures and coverage output on a clean runner.
[Upstream](https://github.com/vitest-dev/vitest/blob/main/README.md)   /   [license](https://github.com/vitest-dev/vitest/blob/main/LICENSE)   •   branch main

# Repository decisions  /  65–67
## R65   jestjs/jest  /  Reserve
**MIT**  •  raw file check only  •  additional check
Compare with Vitest if the chosen Nest template relies on Jest-specific tooling. Avoid maintaining two parallel unit test harnesses.
[Upstream](https://github.com/jestjs/jest/blob/main/README.md)   /   [license](https://github.com/jestjs/jest/blob/main/LICENSE)   •   branch main
## R66   actions/checkout  /  Use
**MIT**  •  raw file check only  •  additional check
Pin CI checkout to a reviewed immutable revision. Minimize token permissions and isolate untrusted changes from secrets. Review updates before advancing the pin.
[Upstream](https://github.com/actions/checkout/blob/main/README.md)   /   [license](https://github.com/actions/checkout/blob/main/LICENSE)   •   branch main
## R67   pnpm/pnpm  /  Use
**MIT**  •  raw file check only  •  additional check
Lock a single workspace package manager. Verify frozen installs and deliberate native build permissions on a clean machine.
[Upstream](https://github.com/pnpm/pnpm/blob/main/README.md)   /   [license](https://github.com/pnpm/pnpm/blob/main/LICENSE)   •   branch main

# Using the work cards
**Read a card independently.** Each page carries a stable team ID and original risk, priority and phase. The delivery wave is the recommended sequence after the comparison. B01–B08 mean local work. Later means a separate scope decision. Excluded means verify absence and retain a paper proposal only. A team P0 label alone cannot override a founder deferral. The card’s scenario supplements the team’s original review gate. No scenario has been run.
**Working set.** When a wave opens, mark its B row IN_PROGRESS and pick one MF item inside it. A parent wave in the prerequisite column means it must be open, not already completed. Close a wave only after reviewing all items within it, recording any authorized exceptions and running its cross-module proof. B09 requires a separate live decision.
**State rules.** DISCOVERY → SPECIFIED → APPROVED → IN_PROGRESS → REVIEW → RELEASE_CANDIDATE → SHIPPED. Use BLOCKED with reason, owner and next step or DEFERRED with a re-entry condition. A local test alone never means shipped. Set result to PASS only for an actual run on an identified revision. A code change after that run requires fresh evidence.
| Work set | Count and use |
|---|---|
| B01 | 3 requirements • planned local scope |
| B02 | 14 requirements • planned local scope |
| B03 | 12 requirements • planned local scope |
| B04 | 19 requirements • planned local scope |
| B05 | 12 requirements • planned local scope |
| B06 | 16 requirements • planned local scope |
| B07 | 14 requirements • planned local scope |
| B08 | 14 requirements • planned local scope |
| Excluded | 20 requirements • no current feature activation |
| Later | 76 requirements • no current feature activation |
**Find records.** Search by MF-094 for onboarding, MF-092 for offers, MF-150 for assessments, MF-176 for retention and MF-180 for continuity. R references point to upstream decisions. T followed by three digits references the team source. T01–T14 are earlier cross-module test IDs.
**Review ledger.** Record the first failing fixture, smallest change, actual rerun, denied-path result, observation on a phone where applicable and fallback. The embedded templates include checklists for decisions, components, endpoints, schema, pull requests, security, release, incidents, bugs, tests and milestone sign-off.

## MF-001 — Email signup and verified address

Sign-in and recovery • T106 • B03 • DISCOVERY • team phase 0 / P0 / Med

E02 / E05 — The earlier report requires verified contacts and treats identity proof as a separate decision. A successful login alone cannot qualify a person.

Bind registration to one provider subject. Store a normalized address and verification timestamp. Keep the account incomplete until phone proof also arrives.

Account → ExternalIdentity → Session → Challenge. Bind provider decisions to issuer, subject, audience and expiry.

**AT-MF-001** Consume a new email challenge once. Replay it after an address change and verify the new address stays unconfirmed.

Security reviewer • R01, R02, R03, R22 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-003   /   Mobile OTP as step-up verification when needed   •   p. 67

Target • B03     /     Evidence • docs/evidence/MF-001     /     Record • FEATURE_TRACKER.csv

## MF-002 — Google OIDC sign in and social account linking

Sign-in and recovery • T107 • B03 • DISCOVERY • team phase 0 / P0 / Med

E02 / E05 — The earlier report requires verified contacts and treats identity proof as a separate decision. A successful login alone cannot qualify a person.

Link Google only from an authenticated settings session with fresh proof of both identities. Use issuer and subject as the unique pair.

Account → ExternalIdentity → Session → Challenge. Bind provider decisions to issuer, subject, audience and expiry.

**AT-MF-002** Link two issuers with the same display email to distinct fixtures. A matching email alone must never merge portfolios.

Security reviewer • R01, R02, R03, R22 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-018   /   Multi-device linked-account conflict resolution   •   p. 82

Target • B03     /     Evidence • docs/evidence/MF-002     /     Record • FEATURE_TRACKER.csv

## MF-003 — Mobile OTP as step-up verification when needed

Sign-in and recovery • T108 • B03 • DISCOVERY • team phase 0 / P0 / Med

E02 / E05 — The earlier report requires verified contacts and treats identity proof as a separate decision. A successful login alone cannot qualify a person.

Require a verified number for registration. Separate the registration challenge from later risk checks and expire each after its configured interval.

Account → ExternalIdentity → Session → Challenge. Bind provider decisions to issuer, subject, audience and expiry.

**AT-MF-003** Verify a simulated code on account A. Reuse it on B, after resend and beyond the retry cap. All three attempts fail without disclosing the number.

Security reviewer • R01, R02, R03, R22 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-001   /   Email signup and verified address   •   p. 65

Target • B03     /     Evidence • docs/evidence/MF-003     /     Record • FEATURE_TRACKER.csv

## MF-004 — TOTP MFA for elevated access

Sign-in and recovery • T109 • B03 • DISCOVERY • team phase 0 / P0 / Med

E02 / E05 — The earlier report requires verified contacts and treats identity proof as a separate decision. A successful login alone cannot qualify a person.

Require fresh provider MFA for staff, privilege changes and Vault step-up. Keep authenticator seeds inside the provider.

Account → ExternalIdentity → Session → Challenge. Bind provider decisions to issuer, subject, audience and expiry.

**AT-MF-004** Try an ordinary session then a fresh second factor. Reuse that assertion outside its approved session and verify the elevated endpoint closes.

Security reviewer • R01, R02, R03, R22 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-122   /   Step-up MFA for sensitive operation   •   p. 186

Target • B03     /     Evidence • docs/evidence/MF-004     /     Record • FEATURE_TRACKER.csv

## MF-005 — Passkeys and device lock future-ready

Sign-in and recovery • T110 • Later • DEFERRED • team phase 0 / P0 / Med

E02 / E05 — The earlier report requires verified contacts and treats identity proof as a separate decision. A successful login alone cannot qualify a person.

Offer passkey enrollment behind a capability check. Record credential identifiers at the provider and name recovery factors explicitly.

Account → ExternalIdentity → Session → Challenge. Bind provider decisions to issuer, subject, audience and expiry.

**AT-MF-005** Enroll on one device and remove it from another. A lost passkey cannot silently fall back to email for officer access.

Security reviewer • R01, R02, R03, R22 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-006   /   Session rotation revocation and recovery   •   p. 70

Target • Later     /     Evidence • docs/evidence/MF-005     /     Record • FEATURE_TRACKER.csv

## MF-006 — Session rotation revocation and recovery

Sign-in and recovery • T111 • B03 • DISCOVERY • team phase 0 / P0 / Med

E02 / E05 — The earlier report requires verified contacts and treats identity proof as a separate decision. A successful login alone cannot qualify a person.

Rotate the session on sign-in and elevation. Track a revocation epoch per account plus a per-device handle.

Account → ExternalIdentity → Session → Challenge. Bind provider decisions to issuer, subject, audience and expiry.

**AT-MF-006** Revoke a device during a draft edit. Its next write fails while another authorized session remains usable. Recovery invalidates old elevated sessions.

Security reviewer • R01, R02, R03, R22 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-014   /   Suspended/deactivated account state   •   p. 78

Target • B03     /     Evidence • docs/evidence/MF-006     /     Record • FEATURE_TRACKER.csv

## MF-007 — Resume interrupted draft after login

Account state • T112 • B03 • DISCOVERY • team phase 0 / P0 / Med

E02 / E06 — The earlier plan requires safe resume and recovery. Add canonical identity, consent history and explicit age eligibility from the team blueprint.

Keep draft references on the server with owner, step and revision. Allow only same-origin return paths from an approved list.

Account → HandleReservation, ConsentEvent, SecurityEvent and Draft. Return personal information only through a self-scoped projection.

**AT-MF-007** Expire the session mid-application. The same person resumes the draft, another sees no title and the submit action never auto-replays.

Identity owner • R01, R23, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-083   /   Application form draft resume and submit   •   p. 147

Target • B03     /     Evidence • docs/evidence/MF-007     /     Record • FEATURE_TRACKER.csv

## MF-008 — Unique username and rename cooldown

Account state • T113 • B04 • DISCOVERY • team phase 0 / P0 / Med

E02 / E06 — The earlier plan requires safe resume and recovery. Add canonical identity, consent history and explicit age eligibility from the team blueprint.

Reserve a canonical handle under a unique index. Store last rename time and a configurable cooldown. Retire ambiguous aliases.

Account → HandleReservation, ConsentEvent, SecurityEvent and Draft. Return personal information only through a self-scoped projection.

**AT-MF-008** Race two case variants of one name. Exactly one wins. Test the next permitted rename one second before and exactly at expiry.

Identity owner • R01, R23, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-019   /   One person many professional personas   •   p. 83

Target • B04     /     Evidence • docs/evidence/MF-008     /     Record • FEATURE_TRACKER.csv

## MF-009 — Account security event history

Account state • T114 • B03 • DISCOVERY • team phase 0 / P0 / Med

E02 / E06 — The earlier plan requires safe resume and recovery. Add canonical identity, consent history and explicit age eligibility from the team blueprint.

Expose a redacted event list for login, account linking, recovery and revocation. Exclude raw IPs and provider tokens.

Account → HandleReservation, ConsentEvent, SecurityEvent and Draft. Return personal information only through a self-scoped projection.

**AT-MF-009** Link then unlink a factor. Both events appear in order for the subject. Another account cannot page through that history.

Identity owner • R01, R23, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-164   /   Audit append-only privileged operations   •   p. 228

Target • B03     /     Evidence • docs/evidence/MF-009     /     Record • FEATURE_TRACKER.csv

## MF-010 — Age gate and consent version capture

Account state • T115 • B03 • DISCOVERY • team phase 0 / P0 / Med

E02 / E06 — The earlier plan requires safe resume and recovery. Add canonical identity, consent history and explicit age eligibility from the team blueprint.

Use an adult-only pilot screen before profile collection. Save notice revision, purpose, choice and timestamp independently for each optional consent.

Account → HandleReservation, ConsentEvent, SecurityEvent and Draft. Return personal information only through a self-scoped projection.

**AT-MF-010** Decline marketing while accepting required terms. Registration can continue. An underage fixture cannot progress to evidence capture.

Identity owner • R01, R23, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-013   /   Privacy export withdrawal and deletion   •   p. 77

Target • B03     /     Evidence • docs/evidence/MF-010     /     Record • FEATURE_TRACKER.csv

## MF-011 — Role/persona onboarding wizard and quick tour

Access and privacy • T116 • B04 • DISCOVERY • team phase 0 / P0 / Med

E05 / E09 — The team turns general access goals into account controls. Preserve safe draft recovery and separate contact verification from elevated access.

Ask about craft, working languages and goals. Save each step separately and offer a skip path for nonessential fields.

Session and ConsentEvent link to an account. A policy decision uses current status and scope. Public content may be cached separately.

**AT-MF-011** A first-time sound trainee skips credits and resumes on a phone. The selected craft persists without granting a staff capability.

Trust lead • R01, R22, R59 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-019   /   One person many professional personas   •   p. 83

Target • B04     /     Evidence • docs/evidence/MF-011     /     Record • FEATURE_TRACKER.csv

## MF-012 — FAQs contextual help and support entry

Access and privacy • T117 • B04 • DISCOVERY • team phase 0 / P0 / Med

E05 / E09 — The team turns general access goals into account controls. Preserve safe draft recovery and separate contact verification from elevated access.

Route contextual help by screen and failure code. A support case may carry a correlation reference and consented narrative.

Session and ConsentEvent link to an account. A policy decision uses current status and scope. Public content may be cached separately.

**AT-MF-012** Open help from a rejected verification. The case contains a useful route and reference, with no image, document number or signed link.

Trust lead • R01, R22, R59 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-163   /   Admin console and case management   •   p. 227

Target • B04     /     Evidence • docs/evidence/MF-012     /     Record • FEATURE_TRACKER.csv

## MF-013 — Privacy export withdrawal and deletion

Access and privacy • T118 • B08 • DISCOVERY • team phase 0 / P0 / Med

E05 / E09 — The team turns general access goals into account controls. Preserve safe draft recovery and separate contact verification from elevated access.

Model rights requests as authenticated cases with separate export, withdrawal and deletion jobs. Scope export to one person and review exceptions.

Session and ConsentEvent link to an account. A policy decision uses current status and scope. Public content may be cached separately.

**AT-MF-013** Withdraw optional sharing while an export is queued. Regenerate against current rights and verify another participant’s private messages are absent.

Trust lead • R01, R22, R59 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-176   /   Data retention export and privacy legal review   •   p. 240

Target • B08     /     Evidence • docs/evidence/MF-013     /     Record • FEATURE_TRACKER.csv

## MF-014 — Suspended/deactivated account state

Access and privacy • T119 • B03 • DISCOVERY • team phase 0 / P0 / Med

E05 / E09 — The team turns general access goals into account controls. Preserve safe draft recovery and separate contact verification from elevated access.

Separate a user pause from a trust suspension. Disable active sessions, hide discovery and retain the appropriate appeal path.

Session and ConsentEvent link to an account. A policy decision uses current status and scope. Public content may be cached separately.

**AT-MF-014** Suspend a publisher with an active session. Cached listings disappear and a direct publish request fails. Reinstatement requires a recorded decision.

Trust lead • R01, R22, R59 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-006   /   Session rotation revocation and recovery   •   p. 70

Target • B03     /     Evidence • docs/evidence/MF-014     /     Record • FEATURE_TRACKER.csv

## MF-015 — Cross-device and offline session test

Access and privacy • T120 • B07 • DISCOVERY • team phase 0 / P0 / Med

E05 / E09 — The team turns general access goals into account controls. Preserve safe draft recovery and separate contact verification from elevated access.

Persist safe draft fields after acknowledgement. Keep private evidence and bearer tokens out of persistent browser caches.

Session and ConsentEvent link to an account. A policy decision uses current status and scope. Public content may be cached separately.

**AT-MF-015** Disconnect after submit but before response. Reconnect from a phone and reconcile by operation key. Exactly one application exists.

Trust lead • R01, R22, R59 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-007   /   Resume interrupted draft after login   •   p. 71

Target • B07     /     Evidence • docs/evidence/MF-015     /     Record • FEATURE_TRACKER.csv

## MF-016 — Cloudflare edge bot and rate-limit protections

Access and privacy • T121 • B08 • DISCOVERY • team phase 0 / P0 / Med

E05 / E09 — The team turns general access goals into account controls. Preserve safe draft recovery and separate contact verification from elevated access.

Set request budgets at the API and optionally at the edge. Key sensitive attempts by account and network with a shared-network allowance.

Session and ConsentEvent link to an account. A policy decision uses current status and scope. Public content may be cached separately.

**AT-MF-016** Exhaust challenge sends for one account. The server returns a bounded retry delay even without the proxy. Other accounts retain normal access.

Trust lead • R01, R22, R59 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-178   /   Cohort limits and hosting budgets   •   p. 242

Target • B08     /     Evidence • docs/evidence/MF-016     /     Record • FEATURE_TRACKER.csv

## MF-017 — CORS and CSRF policy separate from authentication

Access and privacy • T122 • B02 • DISCOVERY • team phase 0 / P0 / Med

E05 / E09 — The team turns general access goals into account controls. Preserve safe draft recovery and separate contact verification from elevated access.

Restrict credentialed origins by environment. Check origin and anti-forgery proof for state-changing cookie requests independently of session verification.

Session and ConsentEvent link to an account. A policy decision uses current status and scope. Public content may be cached separately.

**AT-MF-017** Use a valid cookie with an unapproved origin, then a permitted origin without a token. Neither creates a record. The valid pair succeeds.

Trust lead • R01, R22, R59 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-161   /   Idempotent mutation and retry policy   •   p. 225

Target • B02     /     Evidence • docs/evidence/MF-017     /     Record • FEATURE_TRACKER.csv

## MF-018 — Multi-device linked-account conflict resolution

Access and privacy • T123 • B03 • DISCOVERY • team phase 0 / P0 / Med

E05 / E09 — The team turns general access goals into account controls. Preserve safe draft recovery and separate contact verification from elevated access.

Lock the external identity mapping during link or transfer. Send conflicts to recovery with both accounts protected.

Session and ConsentEvent link to an account. A policy decision uses current status and scope. Public content may be cached separately.

**AT-MF-018** Race two link requests using one subject. One mapping survives and the losing user learns no details about the existing owner.

Trust lead • R01, R22, R59 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-002   /   Google OIDC sign in and social account linking   •   p. 66

Target • B03     /     Evidence • docs/evidence/MF-018     /     Record • FEATURE_TRACKER.csv

## MF-019 — One person many professional personas

Professional profile • T124 • B04 • DISCOVERY • team phase 0 / P0 / Med

E02 / E03 — Keep the newcomer route. A complete filmography, formal training and industry contacts cannot become hidden entry requirements.

Store a single person, a profile and many craft memberships. Treat the selected persona as presentation context.

Profile → CraftMembership and PortfolioItem. Restrict the public projection independently of the private evidence source.

**AT-MF-019** Switch from actor to producer. Profile sections change, yet the producer cannot see applications on someone else’s production.

Craft reviewer • R18, R29, R39 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-020   /   Public vs private profile fields   •   p. 84

Target • B04     /     Evidence • docs/evidence/MF-019     /     Record • FEATURE_TRACKER.csv

## MF-020 — Public vs private profile fields

Professional profile • T125 • B04 • DISCOVERY • team phase 0 / P0 / Med

E02 / E03 — Keep the newcomer route. A complete filmography, formal training and industry contacts cannot become hidden entry requirements.

Build explicit public and owner projections for every field. Default contact, evidence, exact location and availability notes to restricted.

Profile → CraftMembership and PortfolioItem. Restrict the public projection independently of the private evidence source.

**AT-MF-020** Search anonymously after hiding a field. Verify omission in JSON, rendered HTML, snippets, metadata tags and cached cards.

Craft reviewer • R18, R29, R39 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-038   /   Personal safety blocks and contact privacy   •   p. 102

Target • B04     /     Evidence • docs/evidence/MF-020     /     Record • FEATURE_TRACKER.csv

## MF-021 — Names bio avatar pronoun optional and links

Professional profile • T126 • B04 • DISCOVERY • team phase 0 / P0 / Med

E02 / E03 — Keep the newcomer route. A complete filmography, formal training and industry contacts cannot become hidden entry requirements.

Separate stage name from verified name. Make pronouns optional, sanitize biography and restrict outgoing links to safe schemes.

Profile → CraftMembership and PortfolioItem. Restrict the public projection independently of the private evidence source.

**AT-MF-021** Save a multilingual stage name with no pronouns. Reject an executable link and ensure the legal name never appears in the public page.

Craft reviewer • R18, R29, R39 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-020   /   Public vs private profile fields   •   p. 84

Target • B04     /     Evidence • docs/evidence/MF-021     /     Record • FEATURE_TRACKER.csv

## MF-022 — Role-specific craft skill and languages

Professional profile • T127 • B04 • DISCOVERY • team phase 0 / P0 / Med

E02 / E03 — Keep the newcomer route. A complete filmography, formal training and industry contacts cannot become hidden entry requirements.

Join skills and languages through stable taxonomy IDs with proficiency and evidence references. Keep display labels translatable.

Profile → CraftMembership and PortfolioItem. Restrict the public projection independently of the private evidence source.

**AT-MF-022** An editor who also records sound can list Telugu and English once each. Renaming a craft preserves both selections.

Craft reviewer • R18, R29, R39 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-040   /   Film craft taxonomy editable by admins   •   p. 104

Target • B04     /     Evidence • docs/evidence/MF-022     /     Record • FEATURE_TRACKER.csv

## MF-023 — Portfolio photos and showreel references

Professional profile • T128 • B04 • DISCOVERY • team phase 0 / P0 / Med

E02 / E03 — Keep the newcomer route. A complete filmography, formal training and industry contacts cannot become hidden entry requirements.

Accept owned images or approved reel URLs. Track rights declaration, scan status and presentation permission independently on each item.

Profile → CraftMembership and PortfolioItem. Restrict the public projection independently of the private evidence source.

**AT-MF-023** Submit two items and flag one. The clean eligible example still supports an application. The other is absent from reviewer previews until cleared.

Craft reviewer • R18, R29, R39 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-131   /   Quarantine file type size malware scan   •   p. 195

Target • B04     /     Evidence • docs/evidence/MF-023     /     Record • FEATURE_TRACKER.csv

## MF-024 — Availability city region and work mode

Professional profile • T129 • B04 • DISCOVERY • team phase 0 / P0 / Med

E02 / E03 — Keep the newcomer route. A complete filmography, formal training and industry contacts cannot become hidden entry requirements.

Record city-level location, work mode and availability intervals in a chosen time zone. Avoid publishing a home address.

Profile → CraftMembership and PortfolioItem. Restrict the public projection independently of the private evidence source.

**AT-MF-024** Search a night shoot spanning midnight. An overlapping remote-only candidate is excluded from an on-site filter without revealing their calendar.

Craft reviewer • R18, R29, R39 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-081   /   Structured role language region compensation   •   p. 145

Target • B04     /     Evidence • docs/evidence/MF-024     /     Record • FEATURE_TRACKER.csv

## MF-025 — Education training and certification evidence

Professional profile • T130 • B04 • DISCOVERY • team phase 0 / P0 / Med

E02 / E03 — Keep the newcomer route. A complete filmography, formal training and industry contacts cannot become hidden entry requirements.

Route credential proofs through issuer or officer review. Keep a training claim separate from evidence that also establishes identity.

Profile → CraftMembership and PortfolioItem. Restrict the public projection independently of the private evidence source.

**AT-MF-025** Add an unverified diploma. It displays as self-reported and cannot satisfy the application identity gate until an authorized check passes.

Craft reviewer • R18, R29, R39 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-028   /   Identity professional organization badge tiers   •   p. 92

Target • B04     /     Evidence • docs/evidence/MF-025     /     Record • FEATURE_TRACKER.csv

## MF-026 — Film credits self-reported and reviewed

Claims and personas • T131 • Later • DEFERRED • team phase 0 / P0 / Med

E02 / E07 — Separate self-reported experience, reviewed claims and verified identity. The founder left the credit system open. Reserve specialist profiles for actual demand.

Keep a self-reported filmography claim distinct from a completed engagement. Capture role, production, visibility and dispute status.

Account → Persona → Claim. Use a distinct issuer, subject, validity interval and verification source for every reviewed claim.

**AT-MF-026** A creator lists an unreleased short. Editing its title or adding a poster never promotes it to a verified credit.

Product and trust • R39, R56, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-027   /   Project-backed verified credit badge   •   p. 91

Target • Later     /     Evidence • docs/evidence/MF-026     /     Record • FEATURE_TRACKER.csv

## MF-027 — Project-backed verified credit badge

Claims and personas • T132 • Later • DEFERRED • team phase 0 / P0 / Med

E02 / E07 — Separate self-reported experience, reviewed claims and verified identity. The founder left the credit system open. Reserve specialist profiles for actual demand.

Issue a badge only against approved dual confirmation and an active verification policy. Hide contested or revoked badges.

Account → Persona → Claim. Use a distinct issuer, subject, validity interval and verification source for every reviewed claim.

**AT-MF-027** Two participants confirm the same contribution twice. Only one badge exists and a later dispute removes it from public search.

Product and trust • R39, R56, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-095   /   Verified completed credit co-confirmation   •   p. 159

Target • Later     /     Evidence • docs/evidence/MF-027     /     Record • FEATURE_TRACKER.csv

## MF-028 — Identity professional organization badge tiers

Claims and personas • T133 • B04 • DISCOVERY • team phase 0 / P0 / Med

E02 / E07 — Separate self-reported experience, reviewed claims and verified identity. The founder left the credit system open. Reserve specialist profiles for actual demand.

Use narrowly named claims with issuer, scope, expiry and withdrawal. Explain what each check establishes to viewers.

Account → Persona → Claim. Use a distinct issuer, subject, validity interval and verification source for every reviewed claim.

**AT-MF-028** Expire organizational authority while retaining personal proof. Only the representation indicator disappears. Neither displays a payment guarantee.

Product and trust • R39, R56, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-026   /   Film credits self-reported and reviewed   •   p. 90

Target • B04     /     Evidence • docs/evidence/MF-028     /     Record • FEATURE_TRACKER.csv

## MF-029 — Optional company and studio profiles

Claims and personas • T134 • Later • DEFERRED • team phase 0 / P0 / Med

E02 / E07 — Separate self-reported experience, reviewed claims and verified identity. The founder left the credit system open. Reserve specialist profiles for actual demand.

Create an organization record independent of individual identities. Require review of authority before a public studio affiliation.

Account → Persona → Claim. Use a distinct issuer, subject, validity interval and verification source for every reviewed claim.

**AT-MF-029** Two founders claim the same studio name. A pending claimant cannot manage the established studio or inherit its public badge.

Product and trust • R39, R56, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-035   /   Organization membership invite and approval   •   p. 99

Target • Later     /     Evidence • docs/evidence/MF-029     /     Record • FEATURE_TRACKER.csv

## MF-030 — Producer and coordinator qualifications

Claims and personas • T135 • B04 • DISCOVERY • team phase 0 / P0 / Med

E02 / E07 — Separate self-reported experience, reviewed claims and verified identity. The founder left the credit system open. Reserve specialist profiles for actual demand.

Capture coordinator qualifications separately from delegation. Require project-specific authority and verification for publishing actions.

Account → Persona → Claim. Use a distinct issuer, subject, validity interval and verification source for every reviewed claim.

**AT-MF-030** A coordinator with a course certificate can draft for an assigned team. Publication fails without the applicable owner and project checks.

Product and trust • R39, R56, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-079   /   Verified publisher creates role call   •   p. 143

Target • B04     /     Evidence • docs/evidence/MF-030     /     Record • FEATURE_TRACKER.csv

## MF-031 — Sponsor vendor resource-owner profiles

Claims and personas • T136 • Later • DEFERRED • team phase 0 / P0 / Med

E02 / E07 — Separate self-reported experience, reviewed claims and verified identity. The founder left the credit system open. Reserve specialist profiles for actual demand.

Reuse the profile model with a supplier extension for service category and ownership evidence. Hide sponsor finance fields.

Account → Persona → Claim. Use a distinct issuer, subject, validity interval and verification source for every reviewed claim.

**AT-MF-031** Enable an equipment provider persona. The person can edit a catalogue draft but has no ability to solicit money or inspect cast data.

Product and trust • R39, R56, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-101   /   Verified property and equipment lister   •   p. 165

Target • Later     /     Evidence • docs/evidence/MF-031     /     Record • FEATURE_TRACKER.csv

## MF-032 — Investor role visible only with future compliance gating

Claims and personas • T137 • Excluded • DEFERRED • team phase 0 / P0 / Med

E02 / E07 — Separate self-reported experience, reviewed claims and verified identity. The founder left the credit system open. Reserve specialist profiles for actual demand.

Keep investor capability identifiers reserved in the design catalogue only. Any future activation needs a jurisdiction-specific eligibility design.

Account → Persona → Claim. Use a distinct issuer, subject, validity interval and verification source for every reviewed claim.

**AT-MF-032** A forged investor persona produces neither investor search results nor privileged endpoints. Confirm generated clients contain no investment action.

Product and trust • R39, R56, R60 • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-187   /   Investment eligibility and SEBI review   •   p. 251

Target • Excluded     /     Evidence • docs/evidence/MF-032     /     Record • FEATURE_TRACKER.csv

## MF-033 — Film fans and critics limited profile

Claims and personas • T138 • Later • DEFERRED • team phase 0 / P0 / Med

E02 / E07 — Separate self-reported experience, reviewed claims and verified identity. The founder left the credit system open. Reserve specialist profiles for actual demand.

Give fans a limited discussion profile without production entitlements. Make public reviews opt-in and distinct from verification.

Account → Persona → Claim. Use a distinct issuer, subject, validity interval and verification source for every reviewed claim.

**AT-MF-033** A critic can follow an approved public release in a future build. Changing the profile label to director leaves the crew roster inaccessible.

Product and trust • R39, R56, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-058   /   Film reviews and fan discussion   •   p. 122

Target • Later     /     Evidence • docs/evidence/MF-033     /     Record • FEATURE_TRACKER.csv

## MF-034 — Admin trust and superadmin separation

Privilege boundaries • T139 • B03 • DISCOVERY • team phase 0 / P0 / Med

E05 / E06 — Preserve project-scoped access. The team extends the model to organizational invitations and bulk updates. Never give an admin implicit evidence rights.

Separate platform administration, moderation and evidence review. Officers require assignment, recorded purpose and expiring access even for founders.

Principal → GroupMembership → ScopedGrant. Evaluate resource, action, expiry and current case assignment inside the transaction.

**AT-MF-034** Sign in as platform owner, then assigned officer. Only the latter sees a synthetic case during the approved window. Recheck after expiry.

Security reviewer • R01, R23, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-163   /   Admin console and case management   •   p. 227

Target • B03     /     Evidence • docs/evidence/MF-034     /     Record • FEATURE_TRACKER.csv

## MF-035 — Organization membership invite and approval

Privilege boundaries • T140 • Later • DEFERRED • team phase 0 / P0 / Med

E05 / E06 — Preserve project-scoped access. The team extends the model to organizational invitations and bulk updates. Never give an admin implicit evidence rights.

Invite an exact account to a named organization with a single-use token and explicit acceptance. Separate invite and approval rights.

Principal → GroupMembership → ScopedGrant. Evaluate resource, action, expiry and current case assignment inside the transaction.

**AT-MF-035** Forward an invitation to a second account. It fails. Removing the inviter’s authority before acceptance triggers a fresh approval check.

Security reviewer • R01, R23, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-037   /   Temporary project grants and revocations   •   p. 101

Target • Later     /     Evidence • docs/evidence/MF-035     /     Record • FEATURE_TRACKER.csv

## MF-036 — Role group bulk permission updates

Privilege boundaries • T141 • Later • DEFERRED • team phase 0 / P0 / Med

E05 / E06 — Preserve project-scoped access. The team extends the model to organizational invitations and bulk updates. Never give an admin implicit evidence rights.

Preview the permission diff and affected population. Apply a versioned group update atomically and invalidate entitlement caches.

Principal → GroupMembership → ScopedGrant. Evaluate resource, action, expiry and current case assignment inside the transaction.

**AT-MF-036** Attempt to add an out-of-scope privilege among ten valid changes. None apply. A stale preview cannot overwrite a newer group revision.

Security reviewer • R01, R23, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-177   /   Multi-tenant ownership authorization matrix tests   •   p. 241

Target • Later     /     Evidence • docs/evidence/MF-036     /     Record • FEATURE_TRACKER.csv

## MF-037 — Temporary project grants and revocations

Privilege boundaries • T142 • B06 • DISCOVERY • team phase 0 / P0 / Med

E05 / E06 — Preserve project-scoped access. The team extends the model to organizational invitations and bulk updates. Never give an admin implicit evidence rights.

Scope temporary grants to principal, project, action and interval. Recheck at request time even if expiration workers are delayed.

Principal → GroupMembership → ScopedGrant. Evaluate resource, action, expiry and current case assignment inside the transaction.

**AT-MF-037** Pause the cleanup worker and advance the clock. The expired member loses access immediately while a valid adjacent grant still works.

Security reviewer • R01, R23, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-121   /   Project membership and scoped permissions   •   p. 185

Target • B06     /     Evidence • docs/evidence/MF-037     /     Record • FEATURE_TRACKER.csv

## MF-038 — Personal safety blocks and contact privacy

Privilege boundaries • T143 • B04 • DISCOVERY • team phase 0 / P0 / High

E05 / E06 — Preserve project-scoped access. The team extends the model to organizational invitations and bulk updates. Never give an admin implicit evidence rights.

Apply blocks to discovery, invites and unsolicited messages. Keep a separate route for required safety notices and dispute resolution.

Principal → GroupMembership → ScopedGrant. Evaluate resource, action, expiry and current case assignment inside the transaction.

**AT-MF-038** Block a requester after a conversation starts. New contact reveals stop and the person can still file a safety report.

Security reviewer • R01, R23, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-050   /   Direct message request and consent   •   p. 114

Target • B04     /     Evidence • docs/evidence/MF-038     /     Record • FEATURE_TRACKER.csv

## MF-039 — Global locale and script support

Languages and crafts • T144 • B02 • DISCOVERY • team phase 0 / P0 / Med

E03 / E09 — The English launch still needs Indian names, mixed scripts and independently configurable craft and language values.

Store UTF-8, language tags and translation keys. Separate UI locale, profile languages and production dialogue languages.

TaxonomyNode → LocalizedLabel → Alias. Keep IDs stable across name changes and bind old submissions to a catalogue revision.

**AT-MF-039** Render long Telugu and Hindi names on the English form. Switching test locale alters dates and labels while submitted craft IDs remain stable.

Design and craft • R26, R60, R62 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-175   /   Localization accessibility WCAG 2.2 AA   •   p. 239

Target • B02     /     Evidence • docs/evidence/MF-039     /     Record • FEATURE_TRACKER.csv

## MF-040 — Film craft taxonomy editable by admins

Languages and crafts • T145 • B04 • DISCOVERY • team phase 0 / P0 / Med

E03 / E09 — The English launch still needs Indian names, mixed scripts and independently configurable craft and language values.

Version the department tree and alias list. Retire nodes with successor mappings and preserve historical assessment rubrics.

TaxonomyNode → LocalizedLabel → Alias. Keep IDs stable across name changes and bind old submissions to a catalogue revision.

**AT-MF-040** Merge two sound specialties on a test branch. Existing applications still show the original role and new filters find the mapped records.

Design and craft • R26, R60, R62 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-022   /   Role-specific craft skill and languages   •   p. 86

Target • B04     /     Evidence • docs/evidence/MF-040     /     Record • FEATURE_TRACKER.csv

## MF-041 — Follow creator and unfollow

Community • T146 • Later • DEFERRED • team phase 2 / P1 / Med

E04 / E07 — The earlier expansion plan also separates public discussion from private work. Require staff capacity for reports before broadening discovery.

Persist a unique follower pair with privacy checks. Delete future delivery subscriptions on unfollow.

Post → Audience, Reply, Reaction and CaseReference. Delete search and feed projections when visibility contracts.

**AT-MF-041** Follow twice then unfollow before a queued update sends. No new message arrives and follower totals return to baseline.

Community lead • R04, R05, R06 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-038   /   Personal safety blocks and contact privacy   •   p. 102

Target • Later     /     Evidence • docs/evidence/MF-041     /     Record • FEATURE_TRACKER.csv

## MF-042 — Connection approval and rejection

Community • T147 • Later • DEFERRED • team phase 2 / P1 / Med

E04 / E07 — The earlier expansion plan also separates public discussion from private work. Require staff capacity for reports before broadening discovery.

Track requested, accepted, declined and blocked relationships. Require the recipient’s consent before bilateral features activate.

Post → Audience, Reply, Reaction and CaseReference. Delete search and feed projections when visibility contracts.

**AT-MF-042** Cross two requests, decline one and replay an old approval. No duplicate connection or contact disclosure results.

Community lead • R04, R05, R06 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-050   /   Direct message request and consent   •   p. 114

Target • Later     /     Evidence • docs/evidence/MF-042     /     Record • FEATURE_TRACKER.csv

## MF-043 — Public/private feed post lifecycle

Community • T148 • Later • DEFERRED • team phase 2 / P1 / Med

E04 / E07 — The earlier expansion plan also separates public discussion from private work. Require staff capacity for reports before broadening discovery.

Separate draft, published, limited and removed states. Resolve the audience on every feed read and share operation.

Post → Audience, Reply, Reaction and CaseReference. Delete search and feed projections when visibility contracts.

**AT-MF-043** Change a public post to members only. An anonymous reader loses the permalink, thumbnail and cached snippet.

Community lead • R04, R05, R06 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-048   /   Spam prevention and content visibility   •   p. 112

Target • Later     /     Evidence • docs/evidence/MF-043     /     Record • FEATURE_TRACKER.csv

## MF-044 — Image and link attachments on feed

Community • T149 • Later • DEFERRED • team phase 2 / P1 / Med

E04 / E07 — The earlier expansion plan also separates public discussion from private work. Require staff capacity for reports before broadening discovery.

Bind each image to an authorized post. Parse URLs without fetching arbitrary user destinations from application servers.

Post → Audience, Reply, Reaction and CaseReference. Delete search and feed projections when visibility contracts.

**AT-MF-044** Attach an approved image, then remove the post. Its derivative is no longer available. An internal-network preview target is refused.

Community lead • R04, R05, R06 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-131   /   Quarantine file type size malware scan   •   p. 195

Target • Later     /     Evidence • docs/evidence/MF-044     /     Record • FEATURE_TRACKER.csv

## MF-045 — Comments reactions and report

Community • T150 • Later • DEFERRED • team phase 2 / P1 / Med

E04 / E07 — The earlier expansion plan also separates public discussion from private work. Require staff capacity for reports before broadening discovery.

Limit each reaction to an actor and target. Preserve report evidence separately from discussion visibility.

Post → Audience, Reply, Reaction and CaseReference. Delete search and feed projections when visibility contracts.

**AT-MF-045** React twice during reconnection and hide the parent. The count changes once, replies disappear and the case still opens for the reviewer.

Community lead • R04, R05, R06 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-056   /   Moderation takedown user appeal   •   p. 120

Target • Later     /     Evidence • docs/evidence/MF-045     /     Record • FEATURE_TRACKER.csv

## MF-046 — Q&A questions answers and votes

Community • T151 • Later • DEFERRED • team phase 2 / P1 / Med

E04 / E07 — The earlier expansion plan also separates public discussion from private work. Require staff capacity for reports before broadening discovery.

Use question, answer and vote records tied to a public craft topic. Require eligibility before voting and constrain self-promotion.

Post → Audience, Reply, Reaction and CaseReference. Delete search and feed projections when visibility contracts.

**AT-MF-046** One member votes from two devices. The aggregate changes once and a hidden answer contributes nothing to ranking.

Community lead • R04, R05, R06 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-047   /   Answer accepted and edit history   •   p. 111

Target • Later     /     Evidence • docs/evidence/MF-046     /     Record • FEATURE_TRACKER.csv

## MF-047 — Answer accepted and edit history

Community • T152 • Later • DEFERRED • team phase 2 / P1 / Med

E04 / E07 — The earlier expansion plan also separates public discussion from private work. Require staff capacity for reports before broadening discovery.

Link the accepted answer to its revision. Show significant edits to the question owner for reconsideration.

Post → Audience, Reply, Reaction and CaseReference. Delete search and feed projections when visibility contracts.

**AT-MF-047** A third party cannot mark an answer accepted. Removing an accepted revision clears the marker without erasing moderator history.

Community lead • R04, R05, R06 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-046   /   Q&A questions answers and votes   •   p. 110

Target • Later     /     Evidence • docs/evidence/MF-047     /     Record • FEATURE_TRACKER.csv

## MF-048 — Spam prevention and content visibility

Community • T153 • Later • DEFERRED • team phase 2 / P1 / Med

E04 / E07 — The earlier expansion plan also separates public discussion from private work. Require staff capacity for reports before broadening discovery.

Apply posting cooldowns, duplicate checks and reversible visibility holds. Route borderline cases to staff.

Post → Audience, Reply, Reaction and CaseReference. Delete search and feed projections when visibility contracts.

**AT-MF-048** Repeated identical casting messages enter review. A cleared original becomes visible once without restoring all duplicates.

Community lead • R04, R05, R06 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-056   /   Moderation takedown user appeal   •   p. 120

Target • Later     /     Evidence • docs/evidence/MF-048     /     Record • FEATURE_TRACKER.csv

## MF-049 — Topic tags fan clubs and groups

Community • T154 • Later • DEFERRED • team phase 2 / P1 / Med

E04 / E07 — The earlier expansion plan also separates public discussion from private work. Require staff capacity for reports before broadening discovery.

Scope membership and moderation to each group. Keep topic subscriptions separate from joining a private fan club.

Post → Audience, Reply, Reaction and CaseReference. Delete search and feed projections when visibility contracts.

**AT-MF-049** Leave a private club with an active subscription. Subsequent digest output contains no club titles or member counts.

Community lead • R04, R05, R06 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-036   /   Role group bulk permission updates   •   p. 100

Target • Later     /     Evidence • docs/evidence/MF-049     /     Record • FEATURE_TRACKER.csv

## MF-050 — Direct message request and consent

Messaging and redress • T155 • Later • DEFERRED • team phase 2 / P1 / Med

E05 / E07 — Consent and safety reporting belong in hiring. General social messaging, polling and publishing can wait for evidence of moderation capacity.

Create a message request before opening a personal conversation. Require affirmative recipient consent and allow immediate blocking.

Conversation → Participant → Message. Keep moderation evidence in a separate case store with conflict-aware assignment.

**AT-MF-050** A declined sender retries via a second persona. The same account remains blocked and no attachment or phone number appears.

Trust lead • R12, R36, R47 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-038   /   Personal safety blocks and contact privacy   •   p. 102

Target • Later     /     Evidence • docs/evidence/MF-050     /     Record • FEATURE_TRACKER.csv

## MF-051 — Private conversations with attachment permissions

Messaging and redress • T156 • Later • DEFERRED • team phase 2 / P1 / Med

E05 / E07 — Consent and safety reporting belong in hiring. General social messaging, polling and publishing can wait for evidence of moderation capacity.

Authorize attachments against both thread participation and object clearance. Use a dedicated inbox outside the Vault.

Conversation → Participant → Message. Keep moderation evidence in a separate case store with conflict-aware assignment.

**AT-MF-051** Remove a participant after a file preview. Subsequent requests fail and no protected project file can be forwarded into the conversation.

Trust lead • R12, R36, R47 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-129   /   Short-lived authorization checked signed links   •   p. 193

Target • Later     /     Evidence • docs/evidence/MF-051     /     Record • FEATURE_TRACKER.csv

## MF-052 — Notification settings by event

Messaging and redress • T157 • B06 • DISCOVERY • team phase 2 / P1 / Med

E05 / E07 — Consent and safety reporting belong in hiring. General social messaging, polling and publishing can wait for evidence of moderation capacity.

Distinguish optional reminders from security and transactional notices. Store per-channel settings and a revision.

Conversation → Participant → Message. Keep moderation evidence in a separate case store with conflict-aware assignment.

**AT-MF-052** Disable promotional alerts while an offer is pending. The offer remains in the inbox and no optional email is sent.

Trust lead • R12, R36, R47 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-166   /   Email/inapp notifications and preferences   •   p. 230

Target • B06     /     Evidence • docs/evidence/MF-052     /     Record • FEATURE_TRACKER.csv

## MF-053 — Fan creative polls and Greenlight votes

Messaging and redress • T158 • Later • DEFERRED • team phase 2 / P1 / Med

E05 / E07 — Consent and safety reporting belong in hiring. General social messaging, polling and publishing can wait for evidence of moderation capacity.

Restrict creative polls to nonfinancial feedback. Set close times, one vote per eligible person and transparent aggregation.

Conversation → Participant → Message. Keep moderation evidence in a separate case store with conflict-aware assignment.

**AT-MF-053** Submit two votes at closing time. At most one counts. The result creates no investment, reward or ownership record.

Trust lead • R12, R36, R47 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-060   /   Trending relevance without engagement manipulation   •   p. 124

Target • Later     /     Evidence • docs/evidence/MF-053     /     Record • FEATURE_TRACKER.csv

## MF-054 — Save/share permitted public content

Messaging and redress • T159 • Later • DEFERRED • team phase 2 / P1 / Med

E05 / E07 — Consent and safety reporting belong in hiring. General social messaging, polling and publishing can wait for evidence of moderation capacity.

Share a canonical public link only after fresh visibility checks. Save references privately and remove stale previews.

Conversation → Participant → Message. Keep moderation evidence in a separate case store with conflict-aware assignment.

**AT-MF-054** Save an open role then make it private. Reopening the bookmark returns an unavailable state without the old description.

Trust lead • R12, R36, R47 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-043   /   Public/private feed post lifecycle   •   p. 107

Target • Later     /     Evidence • docs/evidence/MF-054     /     Record • FEATURE_TRACKER.csv

## MF-055 — Whistleblower confidential report and appeal

Messaging and redress • T160 • B08 • DISCOVERY • team phase 2 / P1 / Med

E05 / E07 — Consent and safety reporting belong in hiring. General social messaging, polling and publishing can wait for evidence of moderation capacity.

Create an independent restricted reporting queue with anonymous reference where feasible and explicit confidentiality limits.

Conversation → Participant → Message. Keep moderation evidence in a separate case store with conflict-aware assignment.

**AT-MF-055** A report names a production owner. That owner cannot see the reporter, case list or evidence even when opening a general admin screen.

Trust lead • R12, R36, R47 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-151   /   Whistleblower route independent of owner   •   p. 215

Target • B08     /     Evidence • docs/evidence/MF-055     /     Record • FEATURE_TRACKER.csv

## MF-056 — Moderation takedown user appeal

Messaging and redress • T161 • B08 • DISCOVERY • team phase 2 / P1 / Med

E05 / E07 — Consent and safety reporting belong in hiring. General social messaging, polling and publishing can wait for evidence of moderation capacity.

Use temporary measures, a recorded reason, user notice and independent appeal. Separate staff decision from classifier suggestions.

Conversation → Participant → Message. Keep moderation evidence in a separate case store with conflict-aware assignment.

**AT-MF-056** An appeal reverses a hide after review. Restore only the authorized revision and preserve the original decision and reversal.

Trust lead • R12, R36, R47 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-183   /   Public transparency abuse and appeal policy   •   p. 247

Target • B08     /     Evidence • docs/evidence/MF-056     /     Record • FEATURE_TRACKER.csv

## MF-057 — Industry news sourced links and editorial queue

Messaging and redress • T162 • Later • DEFERRED • team phase 2 / P1 / Med

E05 / E07 — Consent and safety reporting belong in hiring. General social messaging, polling and publishing can wait for evidence of moderation capacity.

Record source URL, publisher, publication date, editorial status and permission basis. Publish original summaries only.

Conversation → Participant → Message. Keep moderation evidence in a separate case store with conflict-aware assignment.

**AT-MF-057** Submit the same story through two tracking links. One canonical item reaches editorial review and neither republishes a full article.

Trust lead • R12, R36, R47 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-077   /   Source attribution correction and takedown   •   p. 141

Target • Later     /     Evidence • docs/evidence/MF-057     /     Record • FEATURE_TRACKER.csv

## MF-058 — Film reviews and fan discussion

Messaging and redress • T163 • Later • DEFERRED • team phase 2 / P1 / Med

E05 / E07 — Consent and safety reporting belong in hiring. General social messaging, polling and publishing can wait for evidence of moderation capacity.

Separate opinion from factual claims and let readers collapse spoilers. Provide reporting for harassment and impersonation.

Conversation → Participant → Message. Keep moderation evidence in a separate case store with conflict-aware assignment.

**AT-MF-058** A disputed review is limited pending review. Its rating leaves public aggregates and returns only on a recorded restoration.

Trust lead • R12, R36, R47 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-074   /   Critic summaries without copyrighted repost   •   p. 138

Target • Later     /     Evidence • docs/evidence/MF-058     /     Record • FEATURE_TRACKER.csv

## MF-059 — Newsletter opt-in digest

Messaging and redress • T164 • Later • DEFERRED • team phase 2 / P1 / Med

E05 / E07 — Consent and safety reporting belong in hiring. General social messaging, polling and publishing can wait for evidence of moderation capacity.

Store explicit digest consent with issue and frequency. Check opt-out at dispatch and support a one-action unsubscribe.

Conversation → Participant → Message. Keep moderation evidence in a separate case store with conflict-aware assignment.

**AT-MF-059** Unsubscribe after batch creation. The queued delivery is suppressed while mandatory security alerts remain available.

Trust lead • R12, R36, R47 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-166   /   Email/inapp notifications and preferences   •   p. 230

Target • Later     /     Evidence • docs/evidence/MF-059     /     Record • FEATURE_TRACKER.csv

## MF-060 — Trending relevance without engagement manipulation

Messaging and redress • T165 • Later • DEFERRED • team phase 2 / P1 / Med

E05 / E07 — Consent and safety reporting belong in hiring. General social messaging, polling and publishing can wait for evidence of moderation capacity.

Use an explainable time window and unique eligible participation. Exclude restricted content before producing counts.

Conversation → Participant → Message. Keep moderation evidence in a separate case store with conflict-aware assignment.

**AT-MF-060** One account posts a burst of reactions. Ranking changes only with distinct eligible users and blocked titles stay invisible.

Trust lead • R12, R36, R47 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-165   /   Metrics analytics events privacy minimization   •   p. 229

Target • Later     /     Evidence • docs/evidence/MF-060     /     Record • FEATURE_TRACKER.csv

## MF-061 — Free event creation and RSVP

Events • T166 • Later • DEFERRED • team phase 2 / P2 / Med

E04 / E07 — The wider roadmap includes ticketing. Limit the early concept to free events and external meetings with verified hosts.

Allow approved organizers to publish a free event with time zone and capacity. Save a unique RSVP per account.

Event → RSVP → WaitlistEntry. Serialize on the event for capacity. Resolve venue access again before any notification.

**AT-MF-061** Submit twice for a public screening. One seat is taken and no checkout, invoice or price collection is offered.

Event operator • R10, R34, R37 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-063   /   Organizer eligibility and verification   •   p. 127

Target • Later     /     Evidence • docs/evidence/MF-061     /     Record • FEATURE_TRACKER.csv

## MF-062 — Event capacity and waitlist

Events • T167 • Later • DEFERRED • team phase 2 / P2 / Med

E04 / E07 — The wider roadmap includes ticketing. Limit the early concept to free events and external meetings with verified hosts.

Serialize remaining seat allocation and waitlist promotion. Record queue position by server order.

Event → RSVP → WaitlistEntry. Serialize on the event for capacity. Resolve venue access again before any notification.

**AT-MF-062** Race two requests for the last seat. One waits. Cancel the winner twice and confirm the next eligible person advances exactly once.

Event operator • R10, R34, R37 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-107   /   Conflicting hold concurrency guard   •   p. 171

Target • Later     /     Evidence • docs/evidence/MF-062     /     Record • FEATURE_TRACKER.csv

## MF-063 — Organizer eligibility and verification

Events • T168 • Later • DEFERRED • team phase 2 / P2 / Med

E04 / E07 — The wider roadmap includes ticketing. Limit the early concept to free events and external meetings with verified hosts.

Check organizer identity and authority at publication and again on material venue changes. Pause listings after withdrawal.

Event → RSVP → WaitlistEntry. Serialize on the event for capacity. Resolve venue access again before any notification.

**AT-MF-063** Remove hosting authority after scheduling. The organizer can no longer publish a replacement meeting link or inspect new attendees.

Event operator • R10, R34, R37 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-079   /   Verified publisher creates role call   •   p. 143

Target • Later     /     Evidence • docs/evidence/MF-063     /     Record • FEATURE_TRACKER.csv

## MF-064 — Reminder notifications and calendar links

Events • T169 • Later • DEFERRED • team phase 2 / P2 / Med

E04 / E07 — The wider roadmap includes ticketing. Limit the early concept to free events and external meetings with verified hosts.

Generate one calendar identifier per event with an increasing revision. Cancel prior reminder jobs when dates change.

Event → RSVP → WaitlistEntry. Serialize on the event for capacity. Resolve venue access again before any notification.

**AT-MF-064** Reschedule across a time-zone boundary. One updated calendar item and one correctly timed reminder reach eligible attendees.

Event operator • R10, R34, R37 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-166   /   Email/inapp notifications and preferences   •   p. 230

Target • Later     /     Evidence • docs/evidence/MF-064     /     Record • FEATURE_TRACKER.csv

## MF-065 — Location or online event privacy

Events • T170 • Later • DEFERRED • team phase 2 / P2 / High

E04 / E07 — The wider roadmap includes ticketing. Limit the early concept to free events and external meetings with verified hosts.

Reveal the exact meeting place or online token only to currently approved attendees. Keep public cards coarse.

Event → RSVP → WaitlistEntry. Serialize on the event for capacity. Resolve venue access again before any notification.

**AT-MF-065** Cancel an RSVP immediately before reminder dispatch. Neither the reminder nor the public calendar contains the private venue.

Event operator • R10, R34, R37 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-110   /   Consent-gated contact reveal   •   p. 174

Target • Later     /     Evidence • docs/evidence/MF-065     /     Record • FEATURE_TRACKER.csv

## MF-066 — Ticketing disabled until legal review

Events • T171 • Excluded • DEFERRED • team phase 2 / P2 / High

E04 / E07 — The wider roadmap includes ticketing. Limit the early concept to free events and external meetings with verified hosts.

Exclude payment tables, ticket sales and merchant callbacks. Require a separately reviewed paid-event design.

Event → RSVP → WaitlistEntry. Serialize on the event for capacity. Resolve venue access again before any notification.

**AT-MF-066** Inspect API inventory and client artifacts. A free RSVP accepts no price, cannot allocate a paid tier and creates no payment reference.

Event operator • R10, R34, R37 • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-185   /   Fan patron credits and ticket payment   •   p. 249

Target • Excluded     /     Evidence • docs/evidence/MF-066     /     Record • FEATURE_TRACKER.csv

## MF-067 — Meetup host moderation and attendance options

Events • T172 • Later • DEFERRED • team phase 2 / P2 / Med

E04 / E07 — The wider roadmap includes ticketing. Limit the early concept to free events and external meetings with verified hosts.

Offer optional host check-in using a short event code and a correction channel. Avoid publishing an attendee directory.

Event → RSVP → WaitlistEntry. Serialize on the event for capacity. Resolve venue access again before any notification.

**AT-MF-067** An attendee declines check-in. Their RSVP remains valid. Another organizer cannot flag them absent or see their details.

Event operator • R10, R34, R37 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-146   /   Attendance consent-first opt-in later   •   p. 210

Target • Later     /     Evidence • docs/evidence/MF-067     /     Record • FEATURE_TRACKER.csv

## MF-068 — External meeting links Google Teams Zoom

Events • T173 • Later • DEFERRED • team phase 2 / P2 / Med

E04 / E07 — The wider roadmap includes ticketing. Limit the early concept to free events and external meetings with verified hosts.

Accept organizer-provided HTTPS links for supported meeting providers. Parse exact domains and restrict access by RSVP.

Event → RSVP → WaitlistEntry. Serialize on the event for capacity. Resolve venue access again before any notification.

**AT-MF-068** A deceptive domain with a trusted name in its path fails validation. Only the approved host link appears to confirmed participants.

Event operator • R10, R34, R37 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-088   /   Interview scheduling and external meeting   •   p. 152

Target • Later     /     Evidence • docs/evidence/MF-068     /     Record • FEATURE_TRACKER.csv

## MF-069 — Industry release calendars licensed data

Editorial sources • T174 • Later • DEFERRED • team phase 2 / P2 / Med

E07 / E09 — Treat the earlier news and discovery ideas as a rights-dependent catalogue. Validate each source separately. A working URL cannot establish reuse permission.

Track each calendar entry by source, region, release date and permitted use. Expire items when the feed grant ends.

SourceGrant → SourceItem → Publication. Save attribution, allowed territory, refresh policy, expiry and removal status.

**AT-MF-069** A distributor moves a regional release. Correct only that territory and prevent stale syndicated entries from reappearing.

Editorial reviewer • R23, R37, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-076   /   Hourly ingest source-specific rate budgeting   •   p. 140

Target • Later     /     Evidence • docs/evidence/MF-069     /     Record • FEATURE_TRACKER.csv

## MF-070 — TMDB catalog integration license gate

Editorial sources • T175 • Later • DEFERRED • team phase 2 / P2 / Med

E07 / E09 — Treat the earlier news and discovery ideas as a rights-dependent catalogue. Validate each source separately. A working URL cannot establish reuse permission.

Keep the TMDB adapter disabled pending a recorded use basis, approved attribution and retention policy.

SourceGrant → SourceItem → Publication. Save attribution, allowed territory, refresh policy, expiry and removal status.

**AT-MF-070** Run with no entitlement. No call or cached poster is served. A fixture with permission renders the required attribution.

Editorial reviewer • R23, R37, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-073   /   Trailers and posters authorized embeds   •   p. 137

Target • Later     /     Evidence • docs/evidence/MF-070     /     Record • FEATURE_TRACKER.csv

## MF-071 — IMDb data commercial entitlement gate

Editorial sources • T176 • Later • DEFERRED • team phase 2 / P2 / Med

E07 / E09 — Treat the earlier news and discovery ideas as a rights-dependent catalogue. Validate each source separately. A working URL cannot establish reuse permission.

Distinguish permitted datasets from commercial data contracts. Track each source version and restrict redistribution separately.

SourceGrant → SourceItem → Publication. Save attribution, allowed territory, refresh policy, expiry and removal status.

**AT-MF-071** An unapproved dataset import stops before persistence. A permitted fixture exposes only fields allowed for its use.

Editorial reviewer • R23, R37, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-077   /   Source attribution correction and takedown   •   p. 141

Target • Later     /     Evidence • docs/evidence/MF-071     /     Record • FEATURE_TRACKER.csv

## MF-072 — BookMyShow licensed link out only

Editorial sources • T177 • Later • DEFERRED • team phase 2 / P2 / Med

E07 / E09 — Treat the earlier news and discovery ideas as a rights-dependent catalogue. Validate each source separately. A working URL cannot establish reuse permission.

Allow manually approved outbound destinations. Avoid reproducing inventory, prices, seats or purchase flows.

SourceGrant → SourceItem → Publication. Save attribution, allowed territory, refresh policy, expiry and removal status.

**AT-MF-072** A link redirects to an unapproved destination in a fixture. Suppress the action and keep the rest of the event usable.

Editorial reviewer • R23, R37, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-066   /   Ticketing disabled until legal review   •   p. 130

Target • Later     /     Evidence • docs/evidence/MF-072     /     Record • FEATURE_TRACKER.csv

## MF-073 — Trailers and posters authorized embeds

Editorial sources • T178 • Later • DEFERRED • team phase 2 / P2 / Med

E07 / E09 — Treat the earlier news and discovery ideas as a rights-dependent catalogue. Validate each source separately. A working URL cannot establish reuse permission.

Save media owner, approved embed method, territories and expiry. Load the player only on eligible views.

SourceGrant → SourceItem → Publication. Save attribution, allowed territory, refresh policy, expiry and removal status.

**AT-MF-073** Expire a trailer grant while a poster remains licensed. Only the trailer disappears and cached embeds stop refreshing.

Editorial reviewer • R23, R37, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-077   /   Source attribution correction and takedown   •   p. 141

Target • Later     /     Evidence • docs/evidence/MF-073     /     Record • FEATURE_TRACKER.csv

## MF-074 — Critic summaries without copyrighted repost

Editorial sources • T179 • Later • DEFERRED • team phase 2 / P2 / High

E07 / E09 — Treat the earlier news and discovery ideas as a rights-dependent catalogue. Validate each source separately. A working URL cannot establish reuse permission.

Commission short editorial summaries with attribution and correction history. Flag copied passages for human review.

SourceGrant → SourceItem → Publication. Save attribution, allowed territory, refresh policy, expiry and removal status.

**AT-MF-074** A full pasted review stays in the queue. A reviewer-approved original summary links to its source and supports correction.

Editorial reviewer • R23, R37, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-057   /   Industry news sourced links and editorial queue   •   p. 121

Target • Later     /     Evidence • docs/evidence/MF-074     /     Record • FEATURE_TRACKER.csv

## MF-075 — Box office data licensing check

Editorial sources • T180 • Later • DEFERRED • team phase 2 / P2 / Med

E07 / E09 — Treat the earlier news and discovery ideas as a rights-dependent catalogue. Validate each source separately. A working URL cannot establish reuse permission.

Store provider, currency, gross or net basis, market and as-of date. Prevent unsupported cross-market aggregation.

SourceGrant → SourceItem → Publication. Save attribution, allowed territory, refresh policy, expiry and removal status.

**AT-MF-075** Import a gross and net figure for one title. Display their labels separately and withhold an unlabeled total.

Editorial reviewer • R23, R37, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-069   /   Industry release calendars licensed data   •   p. 133

Target • Later     /     Evidence • docs/evidence/MF-075     /     Record • FEATURE_TRACKER.csv

## MF-076 — Hourly ingest source-specific rate budgeting

Editorial sources • T181 • Later • DEFERRED • team phase 2 / P2 / Med

E07 / E09 — Treat the earlier news and discovery ideas as a rights-dependent catalogue. Validate each source separately. A working URL cannot establish reuse permission.

Budget each ingestion adapter separately. Use conditional updates, backoff, retry caps and a visible last-success time.

SourceGrant → SourceItem → Publication. Save attribution, allowed territory, refresh policy, expiry and removal status.

**AT-MF-076** Simulate a rate limit from one provider. Its next run respects the delay and unrelated sources continue without duplicate entries.

Editorial reviewer • R23, R37, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-178   /   Cohort limits and hosting budgets   •   p. 242

Target • Later     /     Evidence • docs/evidence/MF-076     /     Record • FEATURE_TRACKER.csv

## MF-077 — Source attribution correction and takedown

Editorial sources • T182 • Later • DEFERRED • team phase 2 / P2 / Med

E07 / E09 — Treat the earlier news and discovery ideas as a rights-dependent catalogue. Validate each source separately. A working URL cannot establish reuse permission.

Maintain asset-to-source lineage and a takedown action that purges public copies, search and pending deliveries.

SourceGrant → SourceItem → Publication. Save attribution, allowed territory, refresh policy, expiry and removal status.

**AT-MF-077** Withdraw a source used by three posts. All three lose the asset while independent editorial text remains.

Editorial reviewer • R23, R37, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-056   /   Moderation takedown user appeal   •   p. 120

Target • Later     /     Evidence • docs/evidence/MF-077     /     Record • FEATURE_TRACKER.csv

## MF-078 — Watch parties and OTT handoff future feature

Editorial sources • T183 • Excluded • DEFERRED • team phase 2 / P2 / Med

E07 / E09 — Treat the earlier news and discovery ideas as a rights-dependent catalogue. Validate each source separately. A working URL cannot establish reuse permission.

Reserve a future provider handoff with explicit playback rights and regional checks. Host no shared playback stream.

SourceGrant → SourceItem → Publication. Save attribution, allowed territory, refresh policy, expiry and removal status.

**AT-MF-078** An unsupported territory receives no playback link. Confirm the current build never relays video bytes or accepts event payments.

Editorial reviewer • R23, R37, R60 • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-197   /   Ticketed watch parties and distribution   •   p. 261

Target • Excluded     /     Evidence • docs/evidence/MF-078     /     Record • FEATURE_TRACKER.csv

## MF-079 — Verified publisher creates role call

Opportunity publishing • T184 • B05 • DISCOVERY • team phase 0 / P0 / Med

E02 / E03 — Keep public recruitment ahead of Vault setup. The team’s generic publisher state needs both filmmaker assurance and authentic project evidence.

Check current owner authority, photo ID plus live match, approved project version and supporting evidence before publishing. Leave Vault creation for the offer stage.

Project → ReviewedRevision → OpportunityVersion. Record publisher authority, terms, public summary and evidence reference separately.

**AT-MF-079** Publish a verified short film with no Vault. Repeat after evidence withdrawal and with a different studio’s owner. Both attempts fail.

Hiring lead • R24, R30, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-119   /   Verified project owner creates workspace   •   p. 183

Target • B05     /     Evidence • docs/evidence/MF-079     /     Record • FEATURE_TRACKER.csv

## MF-080 — Opportunity owner draft review publish pause close

Opportunity publishing • T185 • B05 • DISCOVERY • team phase 0 / P0 / Med

E02 / E03 — Keep public recruitment ahead of Vault setup. The team’s generic publisher state needs both filmmaker assurance and authentic project evidence.

Model draft, review, published, paused and closed as explicit transitions. Preserve submitted applications and track material revisions.

Project → ReviewedRevision → OpportunityVersion. Record publisher authority, terms, public summary and evidence reference separately.

**AT-MF-080** Pause during an application draft. Submission is denied with saved work intact. A stale browser cannot republish a closed role.

Hiring lead • R24, R30, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-079   /   Verified publisher creates role call   •   p. 143

Target • B05     /     Evidence • docs/evidence/MF-080     /     Record • FEATURE_TRACKER.csv

## MF-081 — Structured role language region compensation

Opportunity publishing • T186 • B05 • DISCOVERY • team phase 0 / P0 / Med

E02 / E03 — Keep public recruitment ahead of Vault setup. The team’s generic publisher state needs both filmmaker assurance and authentic project evidence.

Require department, role, duties, language, region, engagement type, currency, amount bounds and basis for paid calls. Snapshot at submission.

Project → ReviewedRevision → OpportunityVersion. Record publisher authority, terms, public summary and evidence reference separately.

**AT-MF-081** Reject an inverted range. Publish ₹2,000–3,000 per day and show the same range beside a negotiated ₹3,500 offer.

Hiring lead • R24, R30, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-092   /   Offer letter or engagement agreement draft   •   p. 156

Target • B05     /     Evidence • docs/evidence/MF-081     /     Record • FEATURE_TRACKER.csv

## MF-082 — Explicit paid unpaid internship volunteer terms

Opportunity publishing • T187 • B05 • DISCOVERY • team phase 0 / P0 / Med

E02 / E03 — Keep public recruitment ahead of Vault setup. The team’s generic publisher state needs both filmmaker assurance and authentic project evidence.

Separate internship and volunteer labels from actual pay status. Explain expenses and obtain review for unusual terms.

Project → ReviewedRevision → OpportunityVersion. Record publisher authority, terms, public summary and evidence reference separately.

**AT-MF-082** A paid internship with no period cannot publish. A clearly unpaid role shows the label before the applicant submits.

Hiring lead • R24, R30, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-081   /   Structured role language region compensation   •   p. 145

Target • B05     /     Evidence • docs/evidence/MF-082     /     Record • FEATURE_TRACKER.csv

## MF-083 — Application form draft resume and submit

Applications and rounds • T188 • B06 • DISCOVERY • team phase 0 / P0 / Med

E02 / E04 — Protect timely provisional applications. A filmmaker may configure rounds by role but cannot remove the eligibility or offer gates.

Require verified contacts, one accepted application identity route and eligible work or assessment. Record provisional basis for submitted expert-pending work.

Application → EligibilityBasis → Round → Decision. Keep original terms and the workflow revision for every submitted attempt.

**AT-MF-083** Submit a pending creative test before closing time. Both parties see provisional. An empty assessment draft does not qualify.

Hiring lead • R30, R40, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-089   /   Skill-test opt in anti-free-labor caps   •   p. 153

Target • B06     /     Evidence • docs/evidence/MF-083     /     Record • FEATURE_TRACKER.csv

## MF-084 — Application status applicant visibility

Applications and rounds • T189 • B06 • DISCOVERY • team phase 0 / P0 / Med

E02 / E04 — Protect timely provisional applications. A filmmaker may configure rounds by role but cannot remove the eligibility or offer gates.

Project internal application states into a safe applicant timeline. Hide comparative rankings, officer details and other submissions.

Application → EligibilityBasis → Round → Decision. Keep original terms and the workflow revision for every submitted attempt.

**AT-MF-084** An applicant sees a shortlist change and review-pending indicator. Looking up another application returns no candidate or stage information.

Hiring lead • R30, R40, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-091   /   Human evaluation and appeal routes   •   p. 155

Target • B06     /     Evidence • docs/evidence/MF-084     /     Record • FEATURE_TRACKER.csv

## MF-085 — Applicant withdraw and reapply policy

Applications and rounds • T190 • B06 • DISCOVERY • team phase 0 / P0 / Med

E02 / E04 — Protect timely provisional applications. A filmmaker may configure rounds by role but cannot remove the eligibility or offer gates.

Capture withdrawal time, reason if volunteered and role-specific reapplication policy. Keep the prior submission immutable.

Application → EligibilityBasis → Round → Decision. Keep original terms and the workflow revision for every submitted attempt.

**AT-MF-085** Withdraw during shortlisting. A stale shortlist fails. An allowed reapplication receives a new attempt ID without duplicating the active row.

Hiring lead • R30, R40, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-086   /   Shortlisting reject with respectful message   •   p. 150

Target • B06     /     Evidence • docs/evidence/MF-085     /     Record • FEATURE_TRACKER.csv

## MF-086 — Shortlisting reject with respectful message

Applications and rounds • T191 • B06 • DISCOVERY • team phase 0 / P0 / Med

E02 / E04 — Protect timely provisional applications. A filmmaker may configure rounds by role but cannot remove the eligibility or offer gates.

Require a scoped hiring reviewer to record a reason and a separate candidate-facing message. Make transitions idempotent.

Application → EligibilityBasis → Round → Decision. Keep original terms and the workflow revision for every submitted attempt.

**AT-MF-086** Two reviewers choose opposing outcomes from the same revision. Only one succeeds and exactly one respectful notice is sent.

Hiring lead • R30, R40, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-098   /   No automated consequential hiring decisions   •   p. 162

Target • B06     /     Evidence • docs/evidence/MF-086     /     Record • FEATURE_TRACKER.csv

## MF-087 — Multi-stage configurable interviews

Applications and rounds • T192 • B06 • DISCOVERY • team phase 0 / P0 / Med

E02 / E04 — Protect timely provisional applications. A filmmaker may configure rounds by role but cannot remove the eligibility or offer gates.

Version an ordered workflow per opening with named evaluators, optional rounds and required tests. Snapshot it for each applicant.

Application → EligibilityBasis → Round → Decision. Keep original terms and the workflow revision for every submitted attempt.

**AT-MF-087** Add a new interview to an active call. Existing applicants retain their agreed plan unless a logged migration and notice occur.

Hiring lead • R30, R40, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-089   /   Skill-test opt in anti-free-labor caps   •   p. 153

Target • B06     /     Evidence • docs/evidence/MF-087     /     Record • FEATURE_TRACKER.csv

## MF-088 — Interview scheduling and external meeting

Applications and rounds • T193 • B06 • DISCOVERY • team phase 0 / P0 / Med

E02 / E04 — Protect timely provisional applications. A filmmaker may configure rounds by role but cannot remove the eligibility or offer gates.

Store interview times in UTC with the participant time zone. Protect join details and send revision-aware reminders.

Application → EligibilityBasis → Round → Decision. Keep original terms and the workflow revision for every submitted attempt.

**AT-MF-088** Two coordinators reserve overlapping slots for one reviewer. Reject the conflict and keep the original invitation valid.

Hiring lead • R30, R40, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-068   /   External meeting links Google Teams Zoom   •   p. 132

Target • B06     /     Evidence • docs/evidence/MF-088     /     Record • FEATURE_TRACKER.csv

## MF-089 — Skill-test opt in anti-free-labor caps

Assessment fairness • T194 • B05 • DISCOVERY • team phase 0 / P0 / Med

E02 / E03 — Reuse professional results across compatible roles. Confidential project material requires a separate assessment room with approved-client proof.

Define test duration, effort cap, permitted materials, evaluator and reuse restrictions. Distinguish reusable craft proof from project fit.

RubricVersion → Attempt → ExpertReview → Appeal. A ProjectTest references one call and cannot grant reusable credentials.

**AT-MF-089** A practice task can run in a standard browser. A confidential task requires the separate room. Excessive unpaid production work is held for review.

Craft panel • R31, R33, R50 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-150   /   Optional director-controlled limited skill sandbox   •   p. 214

Target • B05     /     Evidence • docs/evidence/MF-089     /     Record • FEATURE_TRACKER.csv

## MF-090 — Candidate work sample watermarks

Assessment fairness • T195 • B05 • DISCOVERY • team phase 0 / P0 / Med

E02 / E03 — Reuse professional results across compatible roles. Confidential project material requires a separate assessment room with approved-client proof.

Render a per-viewer copy of a candidate sample with a traceable alias and logo. Restrict use to assigned reviewers.

RubricVersion → Attempt → ExpertReview → Appeal. A ProjectTest references one call and cannot grant reusable credentials.

**AT-MF-090** Open the same sample as two evaluators. Each receives a different marked preview and neither receives a direct original link.

Craft panel • R31, R33, R50 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-128   /   Viewer-specific diagonal watermark preview   •   p. 192

Target • B05     /     Evidence • docs/evidence/MF-090     /     Record • FEATURE_TRACKER.csv

## MF-091 — Human evaluation and appeal routes

Assessment fairness • T196 • B05 • DISCOVERY • team phase 0 / P0 / Med

E02 / E03 — Reuse professional results across compatible roles. Confidential project material requires a separate assessment room with approved-client proof.

Assign creative rubrics by craft with conflict disclosure. Keep automated marks and AI suggestions separate from the signed human outcome.

RubricVersion → Attempt → ExpertReview → Appeal. A ProjectTest references one call and cannot grant reusable credentials.

**AT-MF-091** A conflicted expert recuses. A replacement records a qualifying result, and a later appeal routes to a different reviewer.

Craft panel • R31, R33, R50 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-098   /   No automated consequential hiring decisions   •   p. 162

Target • B05     /     Evidence • docs/evidence/MF-091     /     Record • FEATURE_TRACKER.csv

## MF-092 — Offer letter or engagement agreement draft

Offer and engagement • T197 • B07 • DISCOVERY • team phase 0 / P0 / Med

E02 / E06 — Separate selection, offer issue, acceptance, onboarding and completion. An accepted offer alone yields no access to protected project assets.

Version private terms outside Vault. Issue only after selection, current eligibility, government ID plus live match, ready Vault, required rounds and deadline.

Application → OfferVersion → Acceptance → Engagement. The membership grant is a separate state change. Preserve audit history through disputes.

**AT-MF-092** An unresolved provisional candidate fails even with a Vault. Once cleared, an offer below the advertised range can issue with both figures visible.

Hiring and trust • R30, R32, R41 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-119   /   Verified project owner creates workspace   •   p. 183

Target • B07     /     Evidence • docs/evidence/MF-092     /     Record • FEATURE_TRACKER.csv

## MF-093 — Legal terms acceptance and signature provider future

Offer and engagement • T198 • B07 • DISCOVERY • team phase 0 / P0 / High

E02 / E06 — Separate selection, offer issue, acceptance, onboarding and completion. An accepted offer alone yields no access to protected project assets.

Record acceptance of the exact offer hash and agreement revision. Keep onboarding agreements and any external signing evidence separate.

Application → OfferVersion → Acceptance → Engagement. The membership grant is a separate state change. Preserve audit history through disputes.

**AT-MF-093** Change the terms after preview. Acceptance of the outdated revision fails. Retrying the current acceptance produces one receipt.

Hiring and trust • R30, R32, R41 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-094   /   Collaboration onboarding after acceptance   •   p. 158

Target • B07     /     Evidence • docs/evidence/MF-093     /     Record • FEATURE_TRACKER.csv

## MF-094 — Collaboration onboarding after acceptance

Offer and engagement • T199 • B07 • DISCOVERY • team phase 0 / P0 / Med

E02 / E06 — Separate selection, offer issue, acceptance, onboarding and completion. An accepted offer alone yields no access to protected project assets.

Create a pending onboarding case in the acceptance transaction. Require eight ordered steps and hold all protected rights until completion.

Application → OfferVersion → Acceptance → Engagement. The membership grant is a separate state change. Preserve audit history through disputes.

**AT-MF-094** Decline an agreement at step four. Retry after an owner extension and finish. A deadline event alone cannot cancel the accepted offer.

Hiring and trust • R30, R32, R41 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-155   /   Production reporting and role-scoped dashboard   •   p. 219

Target • B07     /     Evidence • docs/evidence/MF-094     /     Record • FEATURE_TRACKER.csv

## MF-095 — Verified completed credit co-confirmation

Offer and engagement • T200 • Later • DEFERRED • team phase 0 / P0 / Med

E02 / E06 — Separate selection, offer issue, acceptance, onboarding and completion. An accepted offer alone yields no access to protected project assets.

Request participant confirmation only after completed work and an approved credit policy. Keep ready-to-work and completed engagement distinct.

Application → OfferVersion → Acceptance → Engagement. The membership grant is a separate state change. Preserve audit history through disputes.

**AT-MF-095** Finish onboarding without completing work. No verified credit appears. A disagreement about screen role opens review instead of automatic publication.

Hiring and trust • R30, R32, R41 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-143   /   Verified screen credits after completion   •   p. 207

Target • Later     /     Evidence • docs/evidence/MF-095     /     Record • FEATURE_TRACKER.csv

## MF-096 — Applicant consent for sharing identity/contact

Offer and engagement • T201 • B06 • DISCOVERY • team phase 0 / P0 / High

E02 / E06 — Separate selection, offer issue, acceptance, onboarding and completion. An accepted offer alone yields no access to protected project assets.

Use purpose-specific contact sharing with recipient, expiry and withdrawal. Never share original identity evidence with hiring staff.

Application → OfferVersion → Acceptance → Engagement. The membership grant is a separate state change. Preserve audit history through disputes.

**AT-MF-096** Permit email sharing with one producer. A different owner sees no email and neither can request the applicant’s ID scan.

Hiring and trust • R30, R32, R41 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-038   /   Personal safety blocks and contact privacy   •   p. 102

Target • B06     /     Evidence • docs/evidence/MF-096     /     Record • FEATURE_TRACKER.csv

## MF-097 — Inquiry inbox and notification

Offer and engagement • T202 • B06 • DISCOVERY • team phase 0 / P0 / Med

E02 / E06 — Separate selection, offer issue, acceptance, onboarding and completion. An accepted offer alone yields no access to protected project assets.

Attach questions to a listing and a participant pair. Keep push notifications generic and authorize the deep link on open.

Application → OfferVersion → Acceptance → Engagement. The membership grant is a separate state change. Preserve audit history through disputes.

**AT-MF-097** An owner delegates then revokes inbox access. The delegate’s old notification cannot open the applicant question.

Hiring and trust • R30, R32, R41 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-166   /   Email/inapp notifications and preferences   •   p. 230

Target • B06     /     Evidence • docs/evidence/MF-097     /     Record • FEATURE_TRACKER.csv

## MF-098 — No automated consequential hiring decisions

Offer and engagement • T203 • B06 • DISCOVERY • team phase 0 / P0 / Med

E02 / E06 — Separate selection, offer issue, acceptance, onboarding and completion. An accepted offer alone yields no access to protected project assets.

Require a named human actor on selection, rejection and creative assessment decisions. Keep suggested feedback editable and attributable.

Application → OfferVersion → Acceptance → Engagement. The membership grant is a separate state change. Preserve audit history through disputes.

**AT-MF-098** A low machine score flags a review but leaves the application open. A worker credential cannot submit a rejection.

Hiring and trust • R30, R32, R41 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-091   /   Human evaluation and appeal routes   •   p. 155

Target • B06     /     Evidence • docs/evidence/MF-098     /     Record • FEATURE_TRACKER.csv

## MF-099 — Mass audition enterprise backlog

Offer and engagement • T204 • Later • DEFERRED • team phase 0 / P0 / Med

E02 / E06 — Separate selection, offer issue, acceptance, onboarding and completion. An accepted offer alone yields no access to protected project assets.

Model batch auditions as a separate capacity and safeguarding review. Keep existing single-call limits until a load study passes.

Application → OfferVersion → Acceptance → Engagement. The membership grant is a separate state change. Preserve audit history through disputes.

**AT-MF-099** A batch request over the current quota fails before creating any candidate records. Ordinary authorized applications remain possible.

Hiring and trust • R30, R32, R41 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-195   /   Enterprise mass auditions VFX workforce   •   p. 259

Target • Later     /     Evidence • docs/evidence/MF-099     /     Record • FEATURE_TRACKER.csv

## MF-100 — Project role assignment and department

Offer and engagement • T205 • B07 • DISCOVERY • team phase 0 / P0 / Med

E02 / E06 — Separate selection, offer issue, acceptance, onboarding and completion. An accepted offer alone yields no access to protected project assets.

Bind the accepted role to a specific project and department. Store the proposed grant separately from active membership.

Application → OfferVersion → Acceptance → Engagement. The membership grant is a separate state change. Preserve audit history through disputes.

**AT-MF-100** Assign camera assistant at step six. Only the limited dashboard opens at step seven. No access to the finance folder is implied.

Hiring and trust • R30, R32, R41 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-137   /   Department and crew roster   •   p. 201

Target • B07     /     Evidence • docs/evidence/MF-100     /     Record • FEATURE_TRACKER.csv

## MF-101 — Verified property and equipment lister

Resource inventory • T206 • Later • DEFERRED • team phase 2 / P0 / Med

E06 / E07 — The earlier marketplace needs private enquiries and no public prices. Add a time-aware asset model only after the core hire works.

Review identity, authority to list and evidence of resource ownership separately from the hiring badge.

Resource → AvailabilityWindow → Hold. Serialize exclusive intervals per asset and avoid storing payment instruments.

**AT-MF-101** A verified filmmaker cannot publish a rented vehicle without authority. A verified provider may list only the reviewed item.

Resource operator • R23, R48, R49 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-118   /   Organization-managed listing access   •   p. 182

Target • Later     /     Evidence • docs/evidence/MF-101     /     Record • FEATURE_TRACKER.csv

## MF-102 — Location equipment vehicle prop service types

Resource inventory • T207 • Later • DEFERRED • team phase 2 / P0 / High

E06 / E07 — The earlier marketplace needs private enquiries and no public prices. Add a time-aware asset model only after the core hire works.

Use discriminated resource types with appropriate dimensions, safety notes and availability units.

Resource → AvailabilityWindow → Hold. Serialize exclusive intervals per asset and avoid storing payment instruments.

**AT-MF-102** Switch a draft from lens to location. Focal length fields disappear, venue requirements become mandatory and stale attributes stay private.

Resource operator • R23, R48, R49 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-114   /   Service and vendor portfolio   •   p. 178

Target • Later     /     Evidence • docs/evidence/MF-102     /     Record • FEATURE_TRACKER.csv

## MF-103 — Listing drafts review publish close

Resource inventory • T208 • Later • DEFERRED • team phase 2 / P0 / Med

E06 / E07 — The earlier marketplace needs private enquiries and no public prices. Add a time-aware asset model only after the core hire works.

Apply review to each material revision. Store a public projection and pause all new enquiries on close.

Resource → AvailabilityWindow → Hold. Serialize exclusive intervals per asset and avoid storing payment instruments.

**AT-MF-103** Edit a published vehicle’s owner. The change waits for review and the unverified contact is never displayed.

Resource operator • R23, R48, R49 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-101   /   Verified property and equipment lister   •   p. 165

Target • Later     /     Evidence • docs/evidence/MF-103     /     Record • FEATURE_TRACKER.csv

## MF-104 — No mandatory published prices or checkout

Resource inventory • T209 • Later • DEFERRED • team phase 2 / P0 / Med

E06 / E07 — The earlier marketplace needs private enquiries and no public prices. Add a time-aware asset model only after the core hire works.

Keep public prices and checkout absent. Route commercial discussions through private, consented enquiries.

Resource → AvailabilityWindow → Hold. Serialize exclusive intervals per asset and avoid storing payment instruments.

**AT-MF-104** Submit a price through an unexpected API field. The public listing, structured data and search index contain no price.

Resource operator • R23, R48, R49 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-110   /   Consent-gated contact reveal   •   p. 174

Target • Later     /     Evidence • docs/evidence/MF-104     /     Record • FEATURE_TRACKER.csv

## MF-105 — Resource availability time windows

Resource inventory • T210 • Later • DEFERRED • team phase 2 / P0 / Med

E06 / E07 — The earlier marketplace needs private enquiries and no public prices. Add a time-aware asset model only after the core hire works.

Use half-open availability intervals with time zone and maintenance blocks. Define the smallest booking unit per asset.

Resource → AvailabilityWindow → Hold. Serialize exclusive intervals per asset and avoid storing payment instruments.

**AT-MF-105** A morning hire ending at noon permits a noon pickup. A maintenance period intersecting either interval excludes it.

Resource operator • R23, R48, R49 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-107   /   Conflicting hold concurrency guard   •   p. 171

Target • Later     /     Evidence • docs/evidence/MF-105     /     Record • FEATURE_TRACKER.csv

## MF-106 — Tentative holds and expiry

Resource inventory • T211 • Later • DEFERRED • team phase 2 / P0 / Med

E06 / E07 — The earlier marketplace needs private enquiries and no public prices. Add a time-aware asset model only after the core hire works.

Issue a tentative hold with a server expiry and explicit release reason. Treat it as a scheduling indication only.

Resource → AvailabilityWindow → Hold. Serialize exclusive intervals per asset and avoid storing payment instruments.

**AT-MF-106** Advance time past expiry with no worker running. A new valid request can reclaim the slot without confirming the old one.

Resource operator • R23, R48, R49 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-117   /   Inventory state available reserved unavailable   •   p. 181

Target • Later     /     Evidence • docs/evidence/MF-106     /     Record • FEATURE_TRACKER.csv

## MF-107 — Conflicting hold concurrency guard

Resource inventory • T212 • Later • DEFERRED • team phase 2 / P0 / Med

E06 / E07 — The earlier marketplace needs private enquiries and no public prices. Add a time-aware asset model only after the core hire works.

Enforce exclusive asset intervals in PostgreSQL. Resolve expired rows inside the same locked transaction before creating a hold.

Resource → AvailabilityWindow → Hold. Serialize exclusive intervals per asset and avoid storing payment instruments.

**AT-MF-107** Run two transactions on the same camera and date. One commits and one reports conflict. A different camera remains bookable.

Resource operator • R23, R48, R49 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-162   /   Optimistic concurrency and soft delete policy   •   p. 226

Target • Later     /     Evidence • docs/evidence/MF-107     /     Record • FEATURE_TRACKER.csv

## MF-108 — Structured enquiry and inbox

Resource governance • T213 • Later • DEFERRED • team phase 2 / P0 / Med

E02 / E07 — Keep direct negotiations between the parties. Separate consent to contact from accepting an enquiry or making a commercial commitment.

Collect dates, intended use, region and a message inside a private enquiry thread. Limit unsolicited requests.

Resource → Enquiry → ConsentGrant. Owner authority and visibility can change after the initial contact request.

**AT-MF-108** Retry an enquiry after timeout. The provider sees one thread with correct dates and no automatic phone disclosure.

Resource operator • R48, R49, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-109   /   Enquiry accept reject close   •   p. 173

Target • Later     /     Evidence • docs/evidence/MF-108     /     Record • FEATURE_TRACKER.csv

## MF-109 — Enquiry accept reject close

Resource governance • T214 • Later • DEFERRED • team phase 2 / P0 / Med

E02 / E07 — Keep direct negotiations between the parties. Separate consent to contact from accepting an enquiry or making a commercial commitment.

Define open, replied, declined and closed states. Separate provider interest from any binding booking.

Resource → Enquiry → ConsentGrant. Owner authority and visibility can change after the initial contact request.

**AT-MF-109** A late accept after closure fails and creates no reservation. The requester can still read the final disposition.

Resource operator • R48, R49, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-106   /   Tentative holds and expiry   •   p. 170

Target • Later     /     Evidence • docs/evidence/MF-109     /     Record • FEATURE_TRACKER.csv

## MF-110 — Consent-gated contact reveal

Resource governance • T215 • Later • DEFERRED • team phase 2 / P0 / High

E02 / E07 — Keep direct negotiations between the parties. Separate consent to contact from accepting an enquiry or making a commercial commitment.

Bind contact disclosure to a recipient, resource and purpose. Record the decision and allow prospective withdrawal.

Resource → Enquiry → ConsentGrant. Owner authority and visibility can change after the initial contact request.

**AT-MF-110** Consent on a lighting enquiry cannot reveal the same number on a location listing. Revocation blocks subsequent reads.

Resource operator • R48, R49, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-096   /   Applicant consent for sharing identity/contact   •   p. 160

Target • Later     /     Evidence • docs/evidence/MF-110     /     Record • FEATURE_TRACKER.csv

## MF-111 — Optional off-platform deal disclaimer

Resource governance • T216 • Later • DEFERRED • team phase 2 / P0 / Med

E02 / E07 — Keep direct negotiations between the parties. Separate consent to contact from accepting an enquiry or making a commercial commitment.

Show an acknowledgement before leaving MAN-FUND. Explain that arrangements and payment occur between participants.

Resource → Enquiry → ConsentGrant. Owner authority and visibility can change after the initial contact request.

**AT-MF-111** Select an external contact route. Show the boundary and record acknowledgement without collecting account or card details.

Resource operator • R48, R49, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-104   /   No mandatory published prices or checkout   •   p. 168

Target • Later     /     Evidence • docs/evidence/MF-111     /     Record • FEATURE_TRACKER.csv

## MF-112 — Resource listing report and dispute

Resource governance • T217 • Later • DEFERRED • team phase 2 / P0 / Med

E02 / E07 — Keep direct negotiations between the parties. Separate consent to contact from accepting an enquiry or making a commercial commitment.

Allow reporters to preserve a private snapshot of a disputed listing. Route safety complaints to an independent queue.

Resource → Enquiry → ConsentGrant. Owner authority and visibility can change after the initial contact request.

**AT-MF-112** Remove the listing after a complaint. The public page is unavailable and the assigned reviewer retains permitted evidence.

Resource operator • R48, R49, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-056   /   Moderation takedown user appeal   •   p. 120

Target • Later     /     Evidence • docs/evidence/MF-112     /     Record • FEATURE_TRACKER.csv

## MF-113 — Geographic search and privacy-safe location

Resource governance • T218 • Later • DEFERRED • team phase 2 / P0 / High

E02 / E07 — Keep direct negotiations between the parties. Separate consent to contact from accepting an enquiry or making a commercial commitment.

Index city and approximate area. Restrict precise coordinates and strip photo geolocation from previews.

Resource → Enquiry → ConsentGrant. Owner authority and visibility can change after the initial contact request.

**AT-MF-113** Zoom and filter a private location repeatedly. Responses expose no exact pin, street address or original metadata.

Resource operator • R48, R49, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-020   /   Public vs private profile fields   •   p. 84

Target • Later     /     Evidence • docs/evidence/MF-113     /     Record • FEATURE_TRACKER.csv

## MF-114 — Service and vendor portfolio

Resource governance • T219 • Later • DEFERRED • team phase 2 / P0 / Med

E02 / E07 — Keep direct negotiations between the parties. Separate consent to contact from accepting an enquiry or making a commercial commitment.

Reference approved portfolio assets by ID with supplier-specific visibility consent. Recheck every public render.

Resource → Enquiry → ConsentGrant. Owner authority and visibility can change after the initial contact request.

**AT-MF-114** Remove the source portfolio item. All vendor cards lose the derivative without breaking other catalogue entries.

Resource operator • R48, R49, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-023   /   Portfolio photos and showreel references   •   p. 87

Target • Later     /     Evidence • docs/evidence/MF-114     /     Record • FEATURE_TRACKER.csv

## MF-115 — No unrelated personal product promotions

Resource governance • T220 • Later • DEFERRED • team phase 2 / P0 / Med

E02 / E07 — Keep direct negotiations between the parties. Separate consent to contact from accepting an enquiry or making a commercial commitment.

Limit listings to production-related goods or services. Require a craft category and moderation rationale for exceptions.

Resource → Enquiry → ConsentGrant. Owner authority and visibility can change after the initial contact request.

**AT-MF-115** A general consumer promotion fails the category check. A prop supplier can appeal with evidence of production use.

Resource operator • R48, R49, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-103   /   Listing drafts review publish close   •   p. 167

Target • Later     /     Evidence • docs/evidence/MF-115     /     Record • FEATURE_TRACKER.csv

## MF-116 — In-kind sponsorship proposal later

Resource governance • T221 • Later • DEFERRED • team phase 2 / P0 / Med

E02 / E07 — Keep direct negotiations between the parties. Separate consent to contact from accepting an enquiry or making a commercial commitment.

Describe a noncash contribution by scope, duration and acknowledgement only after policy review. Keep monetary valuation outside the pilot.

Resource → Enquiry → ConsentGrant. Owner authority and visibility can change after the initial contact request.

**AT-MF-116** A prop loan proposal cannot generate sponsor shares, payout instructions or guaranteed billing.

Resource operator • R48, R49, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-189   /   Sponsor cash and in-kind agreements   •   p. 253

Target • Later     /     Evidence • docs/evidence/MF-116     /     Record • FEATURE_TRACKER.csv

## MF-117 — Inventory state available reserved unavailable

Resource governance • T222 • Later • DEFERRED • team phase 2 / P0 / Med

E02 / E07 — Keep direct negotiations between the parties. Separate consent to contact from accepting an enquiry or making a commercial commitment.

Derive available, held and unavailable states from time windows, maintenance and confirmed owner actions.

Resource → Enquiry → ConsentGrant. Owner authority and visibility can change after the initial contact request.

**AT-MF-117** Take an asset offline during an active enquiry. Future holds stop and existing affected parties receive an update.

Resource operator • R48, R49, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-105   /   Resource availability time windows   •   p. 169

Target • Later     /     Evidence • docs/evidence/MF-117     /     Record • FEATURE_TRACKER.csv

## MF-118 — Organization-managed listing access

Resource governance • T223 • Later • DEFERRED • team phase 2 / P0 / Med

E02 / E07 — Keep direct negotiations between the parties. Separate consent to contact from accepting an enquiry or making a commercial commitment.

Assign listing management by organization and resource. Record the acting member on each change.

Resource → Enquiry → ConsentGrant. Owner authority and visibility can change after the initial contact request.

**AT-MF-118** Remove a rental-house employee while their edit form is open. Submission fails and the asset remains under organization control.

Resource operator • R48, R49, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-035   /   Organization membership invite and approval   •   p. 99

Target • Later     /     Evidence • docs/evidence/MF-118     /     Record • FEATURE_TRACKER.csv

## MF-119 — Verified project owner creates workspace

Project access • T224 • B06 • DISCOVERY • team phase 1 / P0 / Med

E02 / E05 — The owner creates the Vault before issuing an offer. The candidate enters restricted onboarding after acceptance. The team’s workspace roles must preserve both boundaries.

Separate project verification from Vault provisioning. Only the verified owner can create the unique project Vault and mark it ready after a policy check.

Project → Vault → Membership → ScopedGrant. Pending onboarding can expose a limited shell only. Confidential operations require separate current proof.

**AT-MF-119** Race two create calls. One workspace exists. A failed provisioning attempt blocks issuance but leaves public recruitment usable.

Security reviewer • R01, R23, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-124   /   Public project vs private vault segregation   •   p. 188

Target • B06     /     Evidence • docs/evidence/MF-119     /     Record • FEATURE_TRACKER.csv

## MF-120 — Project type film music short reels series

Project access • T225 • B05 • DISCOVERY • team phase 1 / P0 / Med

E02 / E05 — The owner creates the Vault before issuing an offer. The candidate enters restricted onboarding after acceptance. The team’s workspace roles must preserve both boundaries.

Use extensible production formats and an optional episode hierarchy. Require the same evidence and hiring rules for every format.

Project → Vault → Membership → ScopedGrant. Pending onboarding can expose a limited shell only. Confidential operations require separate current proof.

**AT-MF-120** Create a music video, feature, documentary and series. Only the series needs an episode view and all enforce the same publication checks.

Security reviewer • R01, R23, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-079   /   Verified publisher creates role call   •   p. 143

Target • B05     /     Evidence • docs/evidence/MF-120     /     Record • FEATURE_TRACKER.csv

## MF-121 — Project membership and scoped permissions

Project access • T226 • B06 • DISCOVERY • team phase 1 / P0 / Med

E02 / E05 — The owner creates the Vault before issuing an offer. The candidate enters restricted onboarding after acceptance. The team’s workspace roles must preserve both boundaries.

Resolve membership with principal, project, resource, action and expiry. Treat pending onboarding as a distinct restricted state.

Project → Vault → Membership → ScopedGrant. Pending onboarding can expose a limited shell only. Confidential operations require separate current proof.

**AT-MF-121** An editor active on A and invited to B cannot read B’s roster or files by changing an identifier.

Security reviewer • R01, R23, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-037   /   Temporary project grants and revocations   •   p. 101

Target • B06     /     Evidence • docs/evidence/MF-121     /     Record • FEATURE_TRACKER.csv

## MF-122 — Step-up MFA for sensitive operation

Project access • T227 • B06 • DISCOVERY • team phase 1 / P0 / Med

E02 / E05 — The owner creates the Vault before issuing an offer. The candidate enters restricted onboarding after acceptance. The team’s workspace roles must preserve both boundaries.

Tie step-up proof to the active session and operation scope. Require approved client evidence as an additional confidential access condition.

Project → Vault → Membership → ScopedGrant. Pending onboarding can expose a limited shell only. Confidential operations require separate current proof.

**AT-MF-122** A fresh factor in an ordinary browser still fails a protected script request. An expired factor inside the approved client also fails.

Security reviewer • R01, R23, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-004   /   TOTP MFA for elevated access   •   p. 68

Target • B06     /     Evidence • docs/evidence/MF-122     /     Record • FEATURE_TRACKER.csv

## MF-123 — Web-only privileged admin control surface

Project access • T228 • B08 • DISCOVERY • team phase 1 / P0 / Med

E02 / E05 — The owner creates the Vault before issuing an offer. The candidate enters restricted onboarding after acceptance. The team’s workspace roles must preserve both boundaries.

Keep privileged staff tools on the web with explicit service-side role and context checks. Require a separate privileged session.

Project → Vault → Membership → ScopedGrant. Pending onboarding can expose a limited shell only. Confidential operations require separate current proof.

**AT-MF-123** A user changes the client header to web. The restricted API still rejects an ordinary token and records the denied action.

Security reviewer • R01, R23, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-034   /   Admin trust and superadmin separation   •   p. 98

Target • B08     /     Evidence • docs/evidence/MF-123     /     Record • FEATURE_TRACKER.csv

## MF-124 — Public project vs private vault segregation

Project access • T229 • B06 • DISCOVERY • team phase 1 / P0 / High

E02 / E05 — The owner creates the Vault before issuing an offer. The candidate enters restricted onboarding after acceptance. The team’s workspace roles must preserve both boundaries.

Publish an allowlisted project summary referencing the public call. Keep Vault objects, membership and internal titles in private projections.

Project → Vault → Membership → ScopedGrant. Pending onboarding can expose a limited shell only. Confidential operations require separate current proof.

**AT-MF-124** Search the exact title of a private draft. Neither suggestions, page metadata nor result counts reveal its existence.

Security reviewer • R01, R23, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-157   /   Search permission filtering before result render   •   p. 221

Target • B06     /     Evidence • docs/evidence/MF-124     /     Record • FEATURE_TRACKER.csv

## MF-125 — Document folders script revision history

Protected media • T230 • B07 • DISCOVERY • team phase 1 / P0 / Med

E05 / E06 — The founder requires lockdown on confidential operations. Watermarks and signed links are partial controls. Verify the client and the authorized object on delivery.

Store immutable versions under project-owned folders. Resolve permissions using the owning project as well as the requested version.

MediaObject → FileVersion → ScanReceipt → Rendition. Bind each protected response to viewer, approved session, revision and scope.

**AT-MF-125** Move a script between folders. An old reference cannot bypass the new boundary and earlier permitted revisions remain identifiable.

Media security • R17–20, R28, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-134   /   Document version and change approval   •   p. 198

Target • B07     /     Evidence • docs/evidence/MF-125     /     Record • FEATURE_TRACKER.csv

## MF-126 — File SHA256 integrity and timestamp

Protected media • T231 • B04 • DISCOVERY • team phase 1 / P0 / Med

E05 / E06 — The founder requires lockdown on confidential operations. Watermarks and signed links are partial controls. Verify the client and the authorized object on delivery.

Compute a digest during ingestion and separate hashes for derivatives. Store server time, algorithm and processing version.

MediaObject → FileVersion → ScanReceipt → Rendition. Bind each protected response to viewer, approved session, revision and scope.

**AT-MF-126** Change one byte in a synthetic object. A verification job detects the mismatch and withdraws preview eligibility pending review.

Media security • R17–20, R28, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-132   /   Re-encode and metadata strip when safe   •   p. 196

Target • B04     /     Evidence • docs/evidence/MF-126     /     Record • FEATURE_TRACKER.csv

## MF-127 — Encryption at rest and TLS

Protected media • T232 • B02 • DISCOVERY • team phase 1 / P0 / Med

E05 / E06 — The founder requires lockdown on confidential operations. Watermarks and signed links are partial controls. Verify the client and the authorized object on delivery.

Use TLS at exposed endpoints and private encrypted storage. Document key custody, rotation and recovery for each environment.

MediaObject → FileVersion → ScanReceipt → Rendition. Bind each protected response to viewer, approved session, revision and scope.

**AT-MF-127** Rotate the test key and restore a prior backup. Authorized reads succeed through the approved key path and a wrong key fails safely.

Media security • R17–20, R28, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-172   /   Backups restore drill and recovery plan   •   p. 236

Target • B02     /     Evidence • docs/evidence/MF-127     /     Record • FEATURE_TRACKER.csv

## MF-128 — Viewer-specific diagonal watermark preview

Protected media • T233 • B07 • DISCOVERY • team phase 1 / P0 / Med

E05 / E06 — The founder requires lockdown on confidential operations. Watermarks and signed links are partial controls. Verify the client and the authorized object on delivery.

Burn the viewer alias, opaque trace ID and logo into the delivered derivative. Include revision and viewer in cache identity.

MediaObject → FileVersion → ScanReceipt → Rendition. Bind each protected response to viewer, approved session, revision and scope.

**AT-MF-128** Compare previews for two viewers on the same device. Neither receives the other’s watermark, unmarked original or personal ID.

Media security • R17–20, R28, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-129   /   Short-lived authorization checked signed links   •   p. 193

Target • B07     /     Evidence • docs/evidence/MF-128     /     Record • FEATURE_TRACKER.csv

## MF-129 — Short-lived authorization checked signed links

Protected media • T234 • B07 • DISCOVERY • team phase 1 / P0 / Med

E05 / E06 — The founder requires lockdown on confidential operations. Watermarks and signed links are partial controls. Verify the client and the authorized object on delivery.

Use an authenticated preview gateway for confidential media. Limit signed capabilities to narrow operations and short lifetimes.

MediaObject → FileVersion → ScanReceipt → Rendition. Bind each protected response to viewer, approved session, revision and scope.

**AT-MF-129** Revoke membership while viewing page one. Page two and repeat range requests fail even if an old storage grant has time left.

Media security • R17–20, R28, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-133   /   Audit grant revoke preview and download   •   p. 197

Target • B07     /     Evidence • docs/evidence/MF-129     /     Record • FEATURE_TRACKER.csv

## MF-130 — No raw private bucket public exposure

Protected media • T235 • B04 • DISCOVERY • team phase 1 / P0 / Med

E05 / E06 — The founder requires lockdown on confidential operations. Watermarks and signed links are partial controls. Verify the client and the authorized object on delivery.

Deny anonymous object listing and reads. Separate quarantine, cleared originals and presentation derivatives by credential boundary.

MediaObject → FileVersion → ScanReceipt → Rendition. Bind each protected response to viewer, approved session, revision and scope.

**AT-MF-130** Request a known private key anonymously and with a public-image worker. Both fail while the permitted derivative path succeeds.

Media security • R17–20, R28, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-127   /   Encryption at rest and TLS   •   p. 191

Target • B04     /     Evidence • docs/evidence/MF-130     /     Record • FEATURE_TRACKER.csv

## MF-131 — Quarantine file type size malware scan

Protected media • T236 • B04 • DISCOVERY • team phase 1 / P0 / High

E05 / E06 — The founder requires lockdown on confidential operations. Watermarks and signed links are partial controls. Verify the client and the authorized object on delivery.

Check signatures, decoded size, permitted types and scanner status in an isolated worker. Use a pending state until all required results pass.

MediaObject → FileVersion → ScanReceipt → Rendition. Bind each protected response to viewer, approved session, revision and scope.

**AT-MF-131** Upload a mislabeled file and simulate scanner failure. Neither is served and a clean retry produces one cleared result.

Media security • R17–20, R28, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-171   /   Upload quotas and processing budgets   •   p. 235

Target • B04     /     Evidence • docs/evidence/MF-131     /     Record • FEATURE_TRACKER.csv

## MF-132 — Re-encode and metadata strip when safe

Protected media • T237 • B04 • DISCOVERY • team phase 1 / P0 / Med

E05 / E06 — The founder requires lockdown on confidential operations. Watermarks and signed links are partial controls. Verify the client and the authorized object on delivery.

Decode and re-encode permitted formats under memory and time limits. Remove location metadata and validate the result before publication.

MediaObject → FileVersion → ScanReceipt → Rendition. Bind each protected response to viewer, approved session, revision and scope.

**AT-MF-132** Process an image with orientation and GPS data. The output displays correctly with no location and the original stays private.

Media security • R17–20, R28, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-126   /   File SHA256 integrity and timestamp   •   p. 190

Target • B04     /     Evidence • docs/evidence/MF-132     /     Record • FEATURE_TRACKER.csv

## MF-133 — Audit grant revoke preview and download

Protected media • T238 • B07 • DISCOVERY • team phase 1 / P0 / Med

E05 / E06 — The founder requires lockdown on confidential operations. Watermarks and signed links are partial controls. Verify the client and the authorized object on delivery.

Append actor, project, action, object revision, result and reason. Exclude media bytes, tokens and signed query strings.

MediaObject → FileVersion → ScanReceipt → Rendition. Bind each protected response to viewer, approved session, revision and scope.

**AT-MF-133** Grant, view and revoke a document. The ordered events explain the sequence. A denied download also appears without a reusable URL.

Media security • R17–20, R28, R33 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-164   /   Audit append-only privileged operations   •   p. 228

Target • B07     /     Evidence • docs/evidence/MF-133     /     Record • FEATURE_TRACKER.csv

## MF-134 — Document version and change approval

Protected media • T239 • Later • DEFERRED • team phase 1 / P0 / Med

E05 / E06 — The founder requires lockdown on confidential operations. Watermarks and signed links are partial controls. Verify the client and the authorized object on delivery.

Pin approvals to a document digest. Require a new decision on a changed revision and preserve previous evidence.

MediaObject → FileVersion → ScanReceipt → Rendition. Bind each protected response to viewer, approved session, revision and scope.

**AT-MF-134** Approve revision two while revision three is uploaded. Only the reviewed revision becomes approved and its digest stays unchanged.

Media security • R17–20, R28, R33 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-125   /   Document folders script revision history   •   p. 189

Target • Later     /     Evidence • docs/evidence/MF-134     /     Record • FEATURE_TRACKER.csv

## MF-135 — Project lifecycle and production lock baseline

Crew coordination • T240 • Later • DEFERRED • team phase 1 / P0 / Med

E02 / E07 — The first release ends when a new member sees the team and first responsibility. Detailed production tools are separate work.

Model production lock as a versioned baseline with named approvers. Record exceptions as change requests.

Engagement → Assignment → Task. Resolve both the viewer’s project grant and the assignee’s current team membership.

**AT-MF-135** Lock a shooting schedule and edit a date. The approved version remains readable until the change request succeeds.

Production lead • R07, R35, R43 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-136   /   Project board tasks milestones dependencies   •   p. 200

Target • Later     /     Evidence • docs/evidence/MF-135     /     Record • FEATURE_TRACKER.csv

## MF-136 — Project board tasks milestones dependencies

Crew coordination • T241 • B07 • DISCOVERY • team phase 1 / P0 / Med

E02 / E07 — The first release ends when a new member sees the team and first responsibility. Detailed production tools are separate work.

Start with one assigned responsibility and due date. Add dependency edges only after cycle checks and a project boundary review.

Engagement → Assignment → Task. Resolve both the viewer’s project grant and the assignee’s current team membership.

**AT-MF-136** Assign the first task to the new member. A cross-project assignment fails. Later boards must reject a circular dependency.

Production lead • R07, R35, R43 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-155   /   Production reporting and role-scoped dashboard   •   p. 219

Target • B07     /     Evidence • docs/evidence/MF-136     /     Record • FEATURE_TRACKER.csv

## MF-137 — Department and crew roster

Crew coordination • T242 • B07 • DISCOVERY • team phase 1 / P0 / Med

E02 / E07 — The first release ends when a new member sees the team and first responsibility. Detailed production tools are separate work.

Expose the minimum crew directory needed for introductions. Use display names, roles and project contact preferences.

Engagement → Assignment → Task. Resolve both the viewer’s project grant and the assignee’s current team membership.

**AT-MF-137** A new sound assistant sees the assigned lead and duties. A pending member cannot enumerate other departments.

Production lead • R07, R35, R43 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-100   /   Project role assignment and department   •   p. 164

Target • B07     /     Evidence • docs/evidence/MF-137     /     Record • FEATURE_TRACKER.csv

## MF-138 — Autosave conflict resolution and recover draft

Crew coordination • T243 • Later • DEFERRED • team phase 1 / P0 / Med

E02 / E07 — The first release ends when a new member sees the team and first responsibility. Detailed production tools are separate work.

Save drafts against an expected revision and return a recoverable conflict. Keep protected draft content off browser storage.

Engagement → Assignment → Task. Resolve both the viewer’s project grant and the assignee’s current team membership.

**AT-MF-138** Edit the same draft in two tabs. The stale save fails and a permitted user can compare revisions without losing the accepted one.

Production lead • R07, R35, R43 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-162   /   Optimistic concurrency and soft delete policy   •   p. 226

Target • Later     /     Evidence • docs/evidence/MF-138     /     Record • FEATURE_TRACKER.csv

## MF-139 — Notification activity timeline and digest

Crew coordination • T244 • Later • DEFERRED • team phase 1 / P0 / Med

E02 / E07 — The first release ends when a new member sees the team and first responsibility. Detailed production tools are separate work.

Build a project timeline from authorized events. Recheck membership and event sensitivity at digest delivery.

Engagement → Assignment → Task. Resolve both the viewer’s project grant and the assignee’s current team membership.

**AT-MF-139** Remove a member before the weekly digest. No project names or task snippets are sent to the former member.

Production lead • R07, R35, R43 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-166   /   Email/inapp notifications and preferences   •   p. 230

Target • Later     /     Evidence • docs/evidence/MF-139     /     Record • FEATURE_TRACKER.csv

## MF-140 — Public crew/project listing bridge

Crew coordination • T245 • Later • DEFERRED • team phase 1 / P0 / Med

E02 / E07 — The first release ends when a new member sees the team and first responsibility. Detailed production tools are separate work.

Require opt-in by both project and person before projecting participation publicly. Do not infer permission from a crew assignment.

Engagement → Assignment → Task. Resolve both the viewer’s project grant and the assignee’s current team membership.

**AT-MF-140** An unreleased project confirms a hire. No public crew link appears until both parties consent. Withdrawal removes the link.

Production lead • R07, R35, R43 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-096   /   Applicant consent for sharing identity/contact   •   p. 160

Target • Later     /     Evidence • docs/evidence/MF-140     /     Record • FEATURE_TRACKER.csv

## MF-141 — Non-transactional budgets expense claims

Production records • T246 • Later • DEFERRED • team phase 1 / P0 / Med

E05 / E07 — Production operations must remain separate from attendance surveillance, payment processing and public credit verification.

Keep claims and estimates in a project ledger with currency and minor units. Exclude disbursement credentials.

ProductionRecord → Revision → Decision. Separate the subject, submitter and reviewer. Keep evidence purpose-specific.

**AT-MF-141** Approve a synthetic expense. Project totals change once, with no transfer, payment webhook or tax invoice generated.

Operations reviewer • R35, R45, R46 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-142   /   Receipt upload human review and two-person approval   •   p. 206

Target • Later     /     Evidence • docs/evidence/MF-141     /     Record • FEATURE_TRACKER.csv

## MF-142 — Receipt upload human review and two-person approval

Production records • T247 • Later • DEFERRED • team phase 1 / P0 / Med

E05 / E07 — Production operations must remain separate from attendance surveillance, payment processing and public credit verification.

Quarantine receipts and separate submitter from approvers. Bind the two independent approvals to one claim revision.

ProductionRecord → Revision → Decision. Separate the subject, submitter and reviewer. Keep evidence purpose-specific.

**AT-MF-142** A submitter tries to approve twice. Neither counts. Editing the amount invalidates earlier approvals and triggers a fresh review.

Operations reviewer • R35, R45, R46 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-154   /   Expense anomaly flag as review not fraud verdict   •   p. 218

Target • Later     /     Evidence • docs/evidence/MF-142     /     Record • FEATURE_TRACKER.csv

## MF-143 — Verified screen credits after completion

Production records • T248 • Later • DEFERRED • team phase 1 / P0 / High

E05 / E07 — Production operations must remain separate from attendance surveillance, payment processing and public credit verification.

Define a project credit review after delivery with exact wording, participant confirmation and dispute handling.

ProductionRecord → Revision → Decision. Separate the subject, submitter and reviewer. Keep evidence purpose-specific.

**AT-MF-143** A performer contests their credited name. Public verification stays hidden while the accepted employment record is unchanged.

Operations reviewer • R35, R45, R46 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-095   /   Verified completed credit co-confirmation   •   p. 159

Target • Later     /     Evidence • docs/evidence/MF-143     /     Record • FEATURE_TRACKER.csv

## MF-144 — EPK and chain-of-title export later

Production records • T249 • Later • DEFERRED • team phase 1 / P0 / Med

E05 / E07 — Production operations must remain separate from attendance surveillance, payment processing and public credit verification.

Assemble a rights manifest per export with owner, territory, expiry and approval. Keep original contracts restricted.

ProductionRecord → Revision → Decision. Separate the subject, submitter and reviewer. Keep evidence purpose-specific.

**AT-MF-144** Select an expired still for a press kit. The export excludes it and identifies the missing clearance without exposing the contract.

Operations reviewer • R35, R45, R46 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-200   /   Film project IP acquisition mechanisms   •   p. 264

Target • Later     /     Evidence • docs/evidence/MF-144     /     Record • FEATURE_TRACKER.csv

## MF-145 — Interactive node graph dashboards later

Production records • T250 • Later • DEFERRED • team phase 1 / P0 / Med

E05 / E07 — Production operations must remain separate from attendance surveillance, payment processing and public credit verification.

Project authorized relationships into a read-only graph with a table equivalent. Do not duplicate the source of truth.

ProductionRecord → Revision → Decision. Separate the subject, submitter and reviewer. Keep evidence purpose-specific.

**AT-MF-145** Remove a department grant. Its hidden nodes and linking edges disappear from both graph and accessible list.

Operations reviewer • R35, R45, R46 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-136   /   Project board tasks milestones dependencies   •   p. 200

Target • Later     /     Evidence • docs/evidence/MF-145     /     Record • FEATURE_TRACKER.csv

## MF-146 — Attendance consent-first opt-in later

Production records • T251 • Later • DEFERRED • team phase 1 / P0 / Med

E05 / E07 — Production operations must remain separate from attendance surveillance, payment processing and public credit verification.

Offer a voluntary attendance record with correction requests and a non-device route. Keep location history out of scope.

ProductionRecord → Revision → Decision. Separate the subject, submitter and reviewer. Keep evidence purpose-specific.

**AT-MF-146** A crew member without a phone requests a manual correction. No biometric enrollment or continuous tracking is required.

Operations reviewer • R35, R45, R46 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-147   /   No mandatory biometric or covert monitoring   •   p. 211

Target • Later     /     Evidence • docs/evidence/MF-146     /     Record • FEATURE_TRACKER.csv

## MF-147 — No mandatory biometric or covert monitoring

Production records • T252 • B07 • DISCOVERY • team phase 1 / P0 / High

E05 / E07 — Production operations must remain separate from attendance surveillance, payment processing and public credit verification.

Isolate identity proof from attendance. Disable passive camera, microphone and location collection throughout normal coordination.

ProductionRecord → Revision → Decision. Separate the subject, submitter and reviewer. Keep evidence purpose-specific.

**AT-MF-147** Deny all sensor permissions after a synthetic identity check. Routine task completion still works and no background capture starts.

Operations reviewer • R35, R45, R46 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-176   /   Data retention export and privacy legal review   •   p. 240

Target • B07     /     Evidence • docs/evidence/MF-147     /     Record • FEATURE_TRACKER.csv

## MF-148 — DLP risk controls browser limits documented

Vault operations • T253 • B07 • DISCOVERY • team phase 1 / P0 / Med

E02 / E05 — Carry forward protected assessment, revocation and independent escalation. Hold discretionary creative and financial tools behind separate review.

Maintain a tested operation-by-device capability list. Withdraw confidential actions when approved client evidence is absent or stale.

Project → AccessDecision → AuditEvent. Keep confidential assignments and moderation case data out of general project views.

**AT-MF-148** An unsupported phone completes routine onboarding but cannot open the script. Offer an accessible alternative without downgrading the file.

Trust and production • R33, R35, R47 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-150   /   Optional director-controlled limited skill sandbox   •   p. 214

Target • B07     /     Evidence • docs/evidence/MF-148     /     Record • FEATURE_TRACKER.csv

## MF-149 — Private vault incident and leak response

Vault operations • T254 • B08 • DISCOVERY • team phase 1 / P0 / High

E02 / E05 — Carry forward protected assessment, revocation and independent escalation. Hold discretionary creative and financial tools behind separate review.

Open an incident on suspected disclosure, stop affected delivery, preserve minimal audit evidence and alert independent responders.

Project → AccessDecision → AuditEvent. Keep confidential assignments and moderation case data out of general project views.

**AT-MF-149** Simulate a traced derivative leak. Revoke new access, record the containment time and route attribution for review without an automatic ban.

Trust and production • R33, R35, R47 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-174   /   Incident response and breach triage   •   p. 238

Target • B08     /     Evidence • docs/evidence/MF-149     /     Record • FEATURE_TRACKER.csv

## MF-150 — Optional director-controlled limited skill sandbox

Vault operations • T255 • B05 • DISCOVERY • team phase 1 / P0 / Med

E02 / E05 — Carry forward protected assessment, revocation and independent escalation. Hold discretionary creative and financial tools behind separate review.

Make a separate assessment room mandatory for confidential auditions. Issue a time-bound invitation limited to assigned assets.

Project → AccessDecision → AuditEvent. Keep confidential assignments and moderation case data out of general project views.

**AT-MF-150** An applicant opens a dummy confidential scene on an approved client. They cannot list Vault files, and room access stops at expiry.

Trust and production • R33, R35, R47 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-089   /   Skill-test opt in anti-free-labor caps   •   p. 153

Target • B05     /     Evidence • docs/evidence/MF-150     /     Record • FEATURE_TRACKER.csv

## MF-151 — Whistleblower route independent of owner

Vault operations • T256 • B08 • DISCOVERY • team phase 1 / P0 / Med

E02 / E05 — Carry forward protected assessment, revocation and independent escalation. Hold discretionary creative and financial tools behind separate review.

Route protected reports around project management. Partition case identities and assign an alternate reviewer for conflicts.

Project → AccessDecision → AuditEvent. Keep confidential assignments and moderation case data out of general project views.

**AT-MF-151** A report implicates the owner and primary reviewer. Neither can query the case and the alternate can acknowledge it safely.

Trust and production • R33, R35, R47 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-055   /   Whistleblower confidential report and appeal   •   p. 119

Target • B08     /     Evidence • docs/evidence/MF-151     /     Record • FEATURE_TRACKER.csv

## MF-152 — Visual lookbook and short mood reel embed

Vault operations • T257 • Later • DEFERRED • team phase 1 / P0 / Med

E02 / E05 — Carry forward protected assessment, revocation and independent escalation. Hold discretionary creative and financial tools behind separate review.

Store licensed reference links or cleared thumbnails per design board. Restrict third-party embed requests on private pages.

Project → AccessDecision → AuditEvent. Keep confidential assignments and moderation case data out of general project views.

**AT-MF-152** Remove a board member. Shared preview links stop working and unauthorised embeds receive no project referrer.

Trust and production • R33, R35, R47 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-073   /   Trailers and posters authorized embeds   •   p. 137

Target • Later     /     Evidence • docs/evidence/MF-152     /     Record • FEATURE_TRACKER.csv

## MF-153 — Project owner transfer with dual approval

Vault operations • T258 • Later • DEFERRED • team phase 1 / P0 / Med

E02 / E05 — Carry forward protected assessment, revocation and independent escalation. Hold discretionary creative and financial tools behind separate review.

Require the current owner and an independent authorized approver to verify the successor. Rotate delegated privileges at transfer.

Project → AccessDecision → AuditEvent. Keep confidential assignments and moderation case data out of general project views.

**AT-MF-153** A successor loses verification before the second approval. Ownership remains unchanged and no combination of retries bypasses the check.

Trust and production • R33, R35, R47 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-121   /   Project membership and scoped permissions   •   p. 185

Target • Later     /     Evidence • docs/evidence/MF-153     /     Record • FEATURE_TRACKER.csv

## MF-154 — Expense anomaly flag as review not fraud verdict

Vault operations • T259 • Later • DEFERRED • team phase 1 / P0 / Med

E02 / E05 — Carry forward protected assessment, revocation and independent escalation. Hold discretionary creative and financial tools behind separate review.

Flag duplicate receipts or unusual amounts with an explanation. Keep the final decision with a human reviewer.

Project → AccessDecision → AuditEvent. Keep confidential assignments and moderation case data out of general project views.

**AT-MF-154** Two legitimate identical daily costs trigger a review. Clearing one flag never labels the claimant fraudulent or freezes unrelated claims.

Trust and production • R33, R35, R47 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-142   /   Receipt upload human review and two-person approval   •   p. 206

Target • Later     /     Evidence • docs/evidence/MF-154     /     Record • FEATURE_TRACKER.csv

## MF-155 — Production reporting and role-scoped dashboard

Vault operations • T260 • B07 • DISCOVERY • team phase 1 / P0 / Med

E02 / E05 — Carry forward protected assessment, revocation and independent escalation. Hold discretionary creative and financial tools behind separate review.

Provide a minimal dashboard with onboarding status, assigned lead and first responsibility. Scope subsequent reports by role.

Project → AccessDecision → AuditEvent. Keep confidential assignments and moderation case data out of general project views.

**AT-MF-155** A crew member and producer open the same project. The crew member sees their own work and no private hiring queue or cost totals.

Trust and production • R33, R35, R47 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-094   /   Collaboration onboarding after acceptance   •   p. 158

Target • B07     /     Evidence • docs/evidence/MF-155     /     Record • FEATURE_TRACKER.csv

## MF-156 — Universal search categories and facets

Discovery • T261 • B05 • DISCOVERY • team phase 0 / P0 / Med

E04 / E06 — Use an authorized database projection first. A new index must demonstrate a measurable gain and equally prompt removal of restricted content.

Search only published calls and opted-in profiles at first. Support stable pagination by relevance plus ID and filters by craft, region and language.

VisibleProjection → SearchDocument → Cursor. Keep audience and publication versions in the query context.

**AT-MF-156** Insert a new listing between pages. An existing item never repeats under the same snapshot and hidden categories expose no counts.

Search owner • R13, R14, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-158   /   Postgres FTS multilingual strategy and synonyms   •   p. 222

Target • B05     /     Evidence • docs/evidence/MF-156     /     Record • FEATURE_TRACKER.csv

## MF-157 — Search permission filtering before result render

Discovery • T262 • B05 • DISCOVERY • team phase 0 / P0 / Med

E04 / E06 — Use an authorized database projection first. A new index must demonstrate a measurable gain and equally prompt removal of restricted content.

Apply current permissions before matching, scoring, snippets, totals and suggestions. Bind cursors to filter and scope.

VisibleProjection → SearchDocument → Cursor. Keep audience and publication versions in the query context.

**AT-MF-157** Revoke a project grant between pages. The next page cannot reveal private titles or infer record counts from the old cursor.

Search owner • R13, R14, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-177   /   Multi-tenant ownership authorization matrix tests   •   p. 241

Target • B05     /     Evidence • docs/evidence/MF-157     /     Record • FEATURE_TRACKER.csv

## MF-158 — Postgres FTS multilingual strategy and synonyms

Discovery • T263 • B05 • DISCOVERY • team phase 0 / P0 / Med

E04 / E06 — Use an authorized database projection first. A new index must demonstrate a measurable gain and equally prompt removal of restricted content.

Start with PostgreSQL text search and curated craft aliases. Evaluate spelling variants using a small labeled multilingual corpus.

VisibleProjection → SearchDocument → Cursor. Keep audience and publication versions in the query context.

**AT-MF-158** Search editor, local transliterations and an ambiguous title. Record relevant results in the first five and check restricted profiles never appear.

Search owner • R13, R14, R60 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-039   /   Global locale and script support   •   p. 103

Target • B05     /     Evidence • docs/evidence/MF-158     /     Record • FEATURE_TRACKER.csv

## MF-159 — Search saved alerts

Discovery • T264 • Later • DEFERRED • team phase 0 / P0 / Med

E04 / E06 — Use an authorized database projection first. A new index must demonstrate a measurable gain and equally prompt removal of restricted content.

Store a filter expression with delivery consent. Re-run the query under the recipient’s current permissions.

VisibleProjection → SearchDocument → Cursor. Keep audience and publication versions in the query context.

**AT-MF-159** Save a query for an opening that closes before dispatch. No stale result or private term appears in the alert.

Search owner • R13, R14, R60 • NOT RUN

Keep disabled. Before scheduling, record the user need, approval, operating cost and the earlier hiring gates that must still pass.

Related requirement — MF-157   /   Search permission filtering before result render   •   p. 221

Target • Later     /     Evidence • docs/evidence/MF-159     /     Record • FEATURE_TRACKER.csv

## MF-160 — Versioned API error problem details

Platform contracts • T265 • B02 • DISCOVERY • team phase 0 / P0 / Med

E06 / E08 — Apply these team controls horizontally to the earliest route. Add business-specific safeguards within the domain so worker paths cannot bypass them.

Define stable problem codes and a trace reference in OpenAPI. Keep internal stack details and rejected secrets out of responses.

Command → PolicyDecision → Transaction → OutboxEvent. Attach a trace reference and explicit schema version to side effects.

**AT-MF-160** Submit a malformed field and an inaccessible project. One yields a field-level problem and the other reveals no project existence.

API maintainer • R21, R23, R24 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-161   /   Idempotent mutation and retry policy   •   p. 225

Target • B02     /     Evidence • docs/evidence/MF-160     /     Record • FEATURE_TRACKER.csv

## MF-161 — Idempotent mutation and retry policy

Platform contracts • T266 • B02 • DISCOVERY • team phase 0 / P0 / Med

E06 / E08 — Apply these team controls horizontally to the earliest route. Add business-specific safeguards within the domain so worker paths cannot bypass them.

Bind each operation key to actor, route and request digest. Persist the response reference with the mutation and reauthorize on retry.

Command → PolicyDecision → Transaction → OutboxEvent. Attach a trace reference and explicit schema version to side effects.

**AT-MF-161** Replay the same offer acceptance in parallel. One engagement exists. Reuse the key with changed terms and receive a conflict.

API maintainer • R21, R23, R24 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-167   /   Queue outbox retry and poison message recovery   •   p. 231

Target • B02     /     Evidence • docs/evidence/MF-161     /     Record • FEATURE_TRACKER.csv

## MF-162 — Optimistic concurrency and soft delete policy

Platform contracts • T267 • B02 • DISCOVERY • team phase 0 / P0 / Med

E06 / E08 — Apply these team controls horizontally to the earliest route. Add business-specific safeguards within the domain so worker paths cannot bypass them.

Require an expected version for sensitive writes. Separate logical removal from the physical purge of evidence.

Command → PolicyDecision → Transaction → OutboxEvent. Attach a trace reference and explicit schema version to side effects.

**AT-MF-162** Two edits target version four. Only one reaches five. A subsequent purge removes the blob even though a tombstone remains.

API maintainer • R21, R23, R24 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-085   /   Applicant withdraw and reapply policy   •   p. 149

Target • B02     /     Evidence • docs/evidence/MF-162     /     Record • FEATURE_TRACKER.csv

## MF-163 — Admin console and case management

Platform contracts • T268 • B03 • DISCOVERY • team phase 0 / P0 / Med

E06 / E08 — Apply these team controls horizontally to the earliest route. Add business-specific safeguards within the domain so worker paths cannot bypass them.

Assign queue cases by sensitivity and conflict rules. Separate claim, adjudication, escalation and closure events.

Command → PolicyDecision → Transaction → OutboxEvent. Attach a trace reference and explicit schema version to side effects.

**AT-MF-163** Two officers claim a case concurrently. Only the assigned officer can access its evidence and reassignment closes the former grant.

API maintainer • R21, R23, R24 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-034   /   Admin trust and superadmin separation   •   p. 98

Target • B03     /     Evidence • docs/evidence/MF-163     /     Record • FEATURE_TRACKER.csv

## MF-164 — Audit append-only privileged operations

Platform contracts • T269 • B02 • DISCOVERY • team phase 0 / P0 / Med

E06 / E08 — Apply these team controls horizontally to the earliest route. Add business-specific safeguards within the domain so worker paths cannot bypass them.

Give application roles append-only event rights and store periodic independent integrity evidence. Record who accessed the audit viewer.

Command → PolicyDecision → Transaction → OutboxEvent. Attach a trace reference and explicit schema version to side effects.

**AT-MF-164** A staff user can append a permitted decision but cannot edit it. A correction links to the original rather than erasing it.

API maintainer • R21, R23, R24 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-173   /   Structured logs trace IDs sensitive redaction   •   p. 237

Target • B02     /     Evidence • docs/evidence/MF-164     /     Record • FEATURE_TRACKER.csv

## MF-165 — Metrics analytics events privacy minimization

Platform contracts • T270 • B02 • DISCOVERY • team phase 0 / P0 / Med

E06 / E08 — Apply these team controls horizontally to the earliest route. Add business-specific safeguards within the domain so worker paths cannot bypass them.

Define an event allowlist with pseudonymous subject and production keys. Keep project titles, answers and raw identity data out.

Command → PolicyDecision → Transaction → OutboxEvent. Attach a trace reference and explicit schema version to side effects.

**AT-MF-165** Complete two hires for one production. The aggregate increases once and a test email planted in a form appears in no analytics payload.

API maintainer • R21, R23, R24 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-176   /   Data retention export and privacy legal review   •   p. 240

Target • B02     /     Evidence • docs/evidence/MF-165     /     Record • FEATURE_TRACKER.csv

## MF-166 — Email/inapp notifications and preferences

Platform contracts • T271 • B06 • DISCOVERY • team phase 0 / P0 / Med

E06 / E08 — Apply these team controls horizontally to the earliest route. Add business-specific safeguards within the domain so worker paths cannot bypass them.

Write a notification intent with the business event. Render localized, minimal text after rechecking recipient eligibility.

Command → PolicyDecision → Transaction → OutboxEvent. Attach a trace reference and explicit schema version to side effects.

**AT-MF-166** Disconnect the mail sink during issuance. The offer remains issued, the in-app notice exists once and recovery delivers one logical email.

API maintainer • R21, R23, R24 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-052   /   Notification settings by event   •   p. 116

Target • B06     /     Evidence • docs/evidence/MF-166     /     Record • FEATURE_TRACKER.csv

## MF-167 — Queue outbox retry and poison message recovery

Platform contracts • T272 • B02 • DISCOVERY • team phase 0 / P0 / Med

E06 / E08 — Apply these team controls horizontally to the earliest route. Add business-specific safeguards within the domain so worker paths cannot bypass them.

Commit business change and outbox event together. Claim with a lease, deduplicate by event ID and quarantine repeated failures.

Command → PolicyDecision → Transaction → OutboxEvent. Attach a trace reference and explicit schema version to side effects.

**AT-MF-167** Crash after delivery but before acknowledgement. Replay creates no duplicate business effect. A poison item leaves unrelated jobs runnable.

API maintainer • R21, R23, R24 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-172   /   Backups restore drill and recovery plan   •   p. 236

Target • B02     /     Evidence • docs/evidence/MF-167     /     Record • FEATURE_TRACKER.csv

## MF-168 — Feature flags targeted and secure defaults

Platform contracts • T273 • B02 • DISCOVERY • team phase 0 / P0 / Med

E06 / E08 — Apply these team controls horizontally to the earliest route. Add business-specific safeguards within the domain so worker paths cannot bypass them.

Default sensitive features off in unknown environments. Evaluate flags after permission checks and log every administrative change.

Command → PolicyDecision → Transaction → OutboxEvent. Attach a trace reference and explicit schema version to side effects.

**AT-MF-168** Turn on a test flag as an authorized operator. An unqualified user still cannot access the action and a missing config fails closed.

API maintainer • R21, R23, R24 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-182   /   Human review before beta activation   •   p. 246

Target • B02     /     Evidence • docs/evidence/MF-168     /     Record • FEATURE_TRACKER.csv

## MF-169 — OWASP ASVS threat model and validation

Quality and operations • T274 • B01 • DISCOVERY • team phase 0 / P0 / Med

E05 / E08 — Earlier guidance demands privacy, restore and failure evidence. Use the team’s test disciplines and preserve results for the exact revision.

Map trust boundaries and abuse cases to selected ASVS checks. Track test owner, outcome, exception expiry and residual risk.

Control → TestRun → EvidenceReference → Review. Keep synthetic artifacts, access logs and incident records under distinct retention rules.

**AT-MF-169** Walk through account recovery to document preview. An uncovered authorization boundary blocks the release review until assigned and tested.

Release lead • R22, R59, R62–64 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-177   /   Multi-tenant ownership authorization matrix tests   •   p. 241

Target • B01     /     Evidence • docs/evidence/MF-169     /     Record • FEATURE_TRACKER.csv

## MF-170 — Dependency scanning secret scanning SBOM

Quality and operations • T275 • B02 • DISCOVERY • team phase 0 / P0 / Med

E05 / E08 — Earlier guidance demands privacy, restore and failure evidence. Use the team’s test disciplines and preserve results for the exact revision.

Lock dependencies and build a component inventory with source, version, integrity and license. Scan changes for credentials and known issues.

Control → TestRun → EvidenceReference → Review. Keep synthetic artifacts, access logs and incident records under distinct retention rules.

**AT-MF-170** Introduce a harmless scanner fixture to a disposable branch. The gate detects it. Remove it and verify the inventory is reproducible.

Release lead • R22, R59, R62–64 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-179   /   Git reviews CI test evidence   •   p. 243

Target • B02     /     Evidence • docs/evidence/MF-170     /     Record • FEATURE_TRACKER.csv

## MF-171 — Upload quotas and processing budgets

Quality and operations • T276 • B04 • DISCOVERY • team phase 0 / P0 / Med

E05 / E08 — Earlier guidance demands privacy, restore and failure evidence. Use the team’s test disciplines and preserve results for the exact revision.

Reserve upload capacity before granting an intent. Limit bytes, decoded size, concurrent jobs and active time. Reconcile abandoned reservations.

Control → TestRun → EvidenceReference → Review. Keep synthetic artifacts, access logs and incident records under distinct retention rules.

**AT-MF-171** Race two uploads against one remaining quota. One wins. A failed conversion returns capacity without making the file visible.

Release lead • R22, R59, R62–64 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-131   /   Quarantine file type size malware scan   •   p. 195

Target • B04     /     Evidence • docs/evidence/MF-171     /     Record • FEATURE_TRACKER.csv

## MF-172 — Backups restore drill and recovery plan

Quality and operations • T277 • B08 • DISCOVERY • team phase 0 / P0 / Med

E05 / E08 — Earlier guidance demands privacy, restore and failure evidence. Use the team’s test disciplines and preserve results for the exact revision.

Back up database, object manifest, configuration and recovery keys under separate controls. Restore in isolation and reapply deletion records.

Control → TestRun → EvidenceReference → Review. Keep synthetic artifacts, access logs and incident records under distinct retention rules.

**AT-MF-172** Restore an older snapshot containing a deleted fixture. Prove the record stays inaccessible before reconnecting clients. Measure lost time and data.

Release lead • R22, R59, R62–64 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-174   /   Incident response and breach triage   •   p. 238

Target • B08     /     Evidence • docs/evidence/MF-172     /     Record • FEATURE_TRACKER.csv

## MF-173 — Structured logs trace IDs sensitive redaction

Quality and operations • T278 • B02 • DISCOVERY • team phase 0 / P0 / Med

E05 / E08 — Earlier guidance demands privacy, restore and failure evidence. Use the team’s test disciplines and preserve results for the exact revision.

Propagate one trace ID from client request to worker. Redact headers, URLs, bodies and exception metadata before emission.

Control → TestRun → EvidenceReference → Review. Keep synthetic artifacts, access logs and incident records under distinct retention rules.

**AT-MF-173** Place a synthetic token in a failed upload and an exception. Logs correlate the failure without any occurrence of the token.

Release lead • R22, R59, R62–64 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-165   /   Metrics analytics events privacy minimization   •   p. 229

Target • B02     /     Evidence • docs/evidence/MF-173     /     Record • FEATURE_TRACKER.csv

## MF-174 — Incident response and breach triage

Quality and operations • T279 • B08 • DISCOVERY • team phase 0 / P0 / Med

E05 / E08 — Earlier guidance demands privacy, restore and failure evidence. Use the team’s test disciplines and preserve results for the exact revision.

Classify incidents by impact and data category. Record discovery, containment, legal assessment, communications and follow-up.

Control → TestRun → EvidenceReference → Review. Keep synthetic artifacts, access logs and incident records under distinct retention rules.

**AT-MF-174** Run a mock private-link disclosure. The on-call owner invalidates further access and records notification decisions against the applicable clock.

Release lead • R22, R59, R62–64 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-149   /   Private vault incident and leak response   •   p. 213

Target • B08     /     Evidence • docs/evidence/MF-174     /     Record • FEATURE_TRACKER.csv

## MF-175 — Localization accessibility WCAG 2.2 AA

Quality and operations • T280 • B02 • DISCOVERY • team phase 0 / P0 / Med

E05 / E08 — Earlier guidance demands privacy, restore and failure evidence. Use the team’s test disciplines and preserve results for the exact revision.

Use semantic forms, visible focus, readable contrast and externalized text. Include assistive alternatives for timed interactions.

Control → TestRun → EvidenceReference → Review. Keep synthetic artifacts, access logs and incident records under distinct retention rules.

**AT-MF-175** Complete a keyboard-only application with an invalid date. Focus reaches the translated error and the next step works at narrow width and high zoom.

Release lead • R22, R59, R62–64 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-039   /   Global locale and script support   •   p. 103

Target • B02     /     Evidence • docs/evidence/MF-175     /     Record • FEATURE_TRACKER.csv

## MF-176 — Data retention export and privacy legal review

Quality and operations • T281 • B08 • DISCOVERY • team phase 0 / P0 / High

E05 / E08 — Earlier guidance demands privacy, restore and failure evidence. Use the team’s test disciplines and preserve results for the exact revision.

Define purpose, lawful review, trigger, deletion action, processors and proof for every evidence class. Apply the seven-day appeal rule to failed checks.

Control → TestRun → EvidenceReference → Review. Keep synthetic artifacts, access logs and incident records under distinct retention rules.

**AT-MF-176** Appeal just before expiry. Protect only the open case, then purge on resolution. Verify successful originals never enter long-lived backups.

Release lead • R22, R59, R62–64 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-013   /   Privacy export withdrawal and deletion   •   p. 77

Target • B08     /     Evidence • docs/evidence/MF-176     /     Record • FEATURE_TRACKER.csv

## MF-177 — Multi-tenant ownership authorization matrix tests

Release readiness • T282 • B02 • DISCOVERY • team phase 0 / P0 / Med

E08 / E09 — The team introduces an operational release gate. Distinguish local proof, staging readiness and live approval. Mark skipped checks explicitly.

Build a permission suite across public, owner, applicant, peer, other project, expired member, officer and worker identities.

Revision → CheckRun → ReviewDecision → Release. Associate defects with the tested artifact and invalidate stale approvals.

**AT-MF-177** Swap the tenant, project and object independently on read and mutation routes. All mismatches deny and leave business state unchanged.

Release owner • R22, R23, R66 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-121   /   Project membership and scoped permissions   •   p. 185

Target • B02     /     Evidence • docs/evidence/MF-177     /     Record • FEATURE_TRACKER.csv

## MF-178 — Cohort limits and hosting budgets

Release readiness • T283 • B08 • DISCOVERY • team phase 0 / P0 / Med

E08 / E09 — The team introduces an operational release gate. Distinguish local proof, staging readiness and live approval. Mark skipped checks explicitly.

Track invitations, concurrent sessions, provider usage, storage, reviewer backlog and remaining cash. Gate expansion on headroom.

Revision → CheckRun → ReviewDecision → Release. Associate defects with the tested artifact and invalidate stale approvals.

**AT-MF-178** At the configured high watermark, pause new optional media and invitations while preserving safety reports, withdrawals and recovery.

Release owner • R22, R23, R66 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-181   /   Performance load and offline/error tests   •   p. 245

Target • B08     /     Evidence • docs/evidence/MF-178     /     Record • FEATURE_TRACKER.csv

## MF-179 — Git reviews CI test evidence

Release readiness • T284 • B01 • DISCOVERY • team phase 0 / P0 / Med

E08 / E09 — The team introduces an operational release gate. Distinguish local proof, staging readiness and live approval. Mark skipped checks explicitly.

Require a focused diff, ticket reference, review owner, tests and fallback. Preserve actual CI evidence with each reviewed revision.

Revision → CheckRun → ReviewDecision → Release. Associate defects with the tested artifact and invalidate stale approvals.

**AT-MF-179** Change code after a passing run. Old evidence is visibly stale and cannot authorize the changed revision until its checks run.

Release owner • R22, R23, R66 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-180   /   Codex session continuity context and notes   •   p. 244

Target • B01     /     Evidence • docs/evidence/MF-179     /     Record • FEATURE_TRACKER.csv

## MF-180 — Codex session continuity context and notes

Release readiness • T285 • B01 • DISCOVERY • team phase 0 / P0 / Med

E08 / E09 — The team introduces an operational release gate. Distinguish local proof, staging readiness and live approval. Mark skipped checks explicitly.

Keep a short Markdown checkpoint and a machine-readable tracker in the repository. Update both before changing work items.

Revision → CheckRun → ReviewDecision → Release. Associate defects with the tested artifact and invalidate stale approvals.

**AT-MF-180** Open a clean chat with only repository access. It identifies the active ticket, dirty changes, last verified revision and one next test without prior messages.

Release owner • R22, R23, R66 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-179   /   Git reviews CI test evidence   •   p. 243

Target • B01     /     Evidence • docs/evidence/MF-180     /     Record • FEATURE_TRACKER.csv

## MF-181 — Performance load and offline/error tests

Release readiness • T286 • B08 • DISCOVERY • team phase 0 / P0 / Med

E08 / E09 — The team introduces an operational release gate. Distinguish local proof, staging readiness and live approval. Mark skipped checks explicitly.

Run warm and cold workloads separately. Capture concurrency, p50, p95, failures, queue age and device recovery for core journeys.

Revision → CheckRun → ReviewDecision → Release. Associate defects with the tested artifact and invalidate stale approvals.

**AT-MF-181** Compare 10 and 30 synthetic sessions. Disconnect one phone during an offer submission and verify a single recoverable result under load.

Release owner • R22, R23, R66 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-178   /   Cohort limits and hosting budgets   •   p. 242

Target • B08     /     Evidence • docs/evidence/MF-181     /     Record • FEATURE_TRACKER.csv

## MF-182 — Human review before beta activation

Release readiness • T287 • B08 • DISCOVERY • team phase 0 / P0 / Med

E08 / E09 — The team introduces an operational release gate. Distinguish local proof, staging readiness and live approval. Mark skipped checks explicitly.

Record a release decision with named reviewers, build identifier, blockers, rollback owner and date. Default to closed enrollment.

Revision → CheckRun → ReviewDecision → Release. Associate defects with the tested artifact and invalidate stale approvals.

**AT-MF-182** Remove one mandatory review or change the build after approval. Invitation delivery remains disabled until the correct release is reviewed.

Release owner • R22, R23, R66 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-174   /   Incident response and breach triage   •   p. 238

Target • B08     /     Evidence • docs/evidence/MF-182     /     Record • FEATURE_TRACKER.csv

## MF-183 — Public transparency abuse and appeal policy

Release readiness • T288 • B08 • DISCOVERY • team phase 0 / P0 / Med

E08 / E09 — The team introduces an operational release gate. Distinguish local proof, staging readiness and live approval. Mark skipped checks explicitly.

Publish plain-language reporting, appeal, badge and privacy explanations. Attach policy versions and provide accessible contact routes.

Revision → CheckRun → ReviewDecision → Release. Associate defects with the tested artifact and invalidate stale approvals.

**AT-MF-183** Report a misleading role as a newcomer and track the case privately. The accused party cannot see the reporter’s identity.

Release owner • R22, R23, R66 • NOT RUN

Retain the fixture, expected and observed outcome, failing path and exact command with the tested revision. Record any unrun checks.

Related requirement — MF-056   /   Moderation takedown user appeal   •   p. 120

Target • B08     /     Evidence • docs/evidence/MF-183     /     Record • FEATURE_TRACKER.csv

## MF-184 — Donations and reward crowdfunding

Funding and commerce • T289 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E01 / E07 — The founder deferred credits. Team phases 3–5 exclude financial execution. Keep consumer protection, legal scope, pricing and partner approvals unresolved.

Require separate review of campaign approval, refunds, misuse and beneficiary verification before any fundraising design proceeds.

Record proposals only in a decision register. No live ledger, payment, investment, monetary entitlement or balance changes are authorized.

**AT-MF-184** Search the released route inventory for donation intake. No live campaign can collect funds or issue a reward.

Founder and counsel • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-186   /   Escrow or regulated payment partner   •   p. 250

Target • Excluded     /     Evidence • docs/evidence/MF-184     /     Record • FEATURE_TRACKER.csv

## MF-185 — Fan patron credits and ticket payment

Funding and commerce • T290 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E01 / E07 — The founder deferred credits. Team phases 3–5 exclude financial execution. Keep consumer protection, legal scope, pricing and partner approvals unresolved.

Separate fan recognition, any stored balance and paid tickets into independent future decisions. Keep hiring completion unrelated to rewards.

Record proposals only in a decision register. No live ledger, payment, investment, monetary entitlement or balance changes are authorized.

**AT-MF-185** A free RSVP and completed hire leave no wallet, balance or paid ticket. The UI cannot redeem a credit.

Founder and counsel • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-066   /   Ticketing disabled until legal review   •   p. 130

Target • Excluded     /     Evidence • docs/evidence/MF-185     /     Record • FEATURE_TRACKER.csv

## MF-186 — Escrow or regulated payment partner

Funding and commerce • T291 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E01 / E07 — The founder deferred credits. Team phases 3–5 exclude financial execution. Keep consumer protection, legal scope, pricing and partner approvals unresolved.

Document who would hold funds, own disputes and authorize releases before considering a partner. Keep all custody outside the build.

Record proposals only in a decision register. No live ledger, payment, investment, monetary entitlement or balance changes are authorized.

**AT-MF-186** Confirm no escrow secrets, funds ledger or real callback handler are present. An approved hire does not create a transfer.

Founder and counsel • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-199   /   Revenue disbursement reconciliation and audit   •   p. 263

Target • Excluded     /     Evidence • docs/evidence/MF-186     /     Record • FEATURE_TRACKER.csv

## MF-187 — Investment eligibility and SEBI review

Funding and commerce • T292 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E01 / E07 — The founder deferred credits. Team phases 3–5 exclude financial execution. Keep consumer protection, legal scope, pricing and partner approvals unresolved.

Obtain jurisdiction-specific advice on solicitation and eligibility before designing investor access. Keep invitations to invest out of public pages.

Record proposals only in a decision register. No live ledger, payment, investment, monetary entitlement or balance changes are authorized.

**AT-MF-187** An anonymous visitor and a verified producer receive identical absence of investment actions or return projections.

Founder and counsel • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-198   /   Multi-jurisdiction financial compliance   •   p. 262

Target • Excluded     /     Evidence • docs/evidence/MF-187     /     Record • FEATURE_TRACKER.csv

## MF-188 — Revenue share and recoupment waterfall

Funding and commerce • T293 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E01 / E07 — The founder deferred credits. Team phases 3–5 exclude financial execution. Keep consumer protection, legal scope, pricing and partner approvals unresolved.

Specify contract versions, permitted income bases and dispute procedures on paper before developing recoupment logic.

Record proposals only in a decision register. No live ledger, payment, investment, monetary entitlement or balance changes are authorized.

**AT-MF-188** A completed production in the pilot produces no inferred entitlement, return or automatic share calculation.

Founder and counsel • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-199   /   Revenue disbursement reconciliation and audit   •   p. 263

Target • Excluded     /     Evidence • docs/evidence/MF-188     /     Record • FEATURE_TRACKER.csv

## MF-189 — Sponsor cash and in-kind agreements

Funding and commerce • T294 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E01 / E07 — The founder deferred credits. Team phases 3–5 exclude financial execution. Keep consumer protection, legal scope, pricing and partner approvals unresolved.

Require legal and accounting review of cash and in-kind sponsorship agreements separately from simple resource enquiries.

Record proposals only in a decision register. No live ledger, payment, investment, monetary entitlement or balance changes are authorized.

**AT-MF-189** A vendor conversation cannot be converted automatically into exclusivity, publicity consent or a cash obligation.

Founder and counsel • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-116   /   In-kind sponsorship proposal later   •   p. 180

Target • Excluded     /     Evidence • docs/evidence/MF-189     /     Record • FEATURE_TRACKER.csv

## MF-190 — Brand/academy/vendor business plans

Funding and commerce • T295 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E01 / E07 — The founder deferred credits. Team phases 3–5 exclude financial execution. Keep consumer protection, legal scope, pricing and partner approvals unresolved.

Define organization entitlements, cancellation and support obligations before considering paid tiers for institutions or vendors.

Record proposals only in a decision register. No live ledger, payment, investment, monetary entitlement or balance changes are authorized.

**AT-MF-190** Creating a studio or academy profile does not invoke billing, trial conversion or recurring renewal.

Founder and counsel • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-191   /   Monetized listing boosts and subscriptions   •   p. 255

Target • Excluded     /     Evidence • docs/evidence/MF-190     /     Record • FEATURE_TRACKER.csv

## MF-191 — Monetized listing boosts and subscriptions

Funding and commerce • T296 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E01 / E07 — The founder deferred credits. Team phases 3–5 exclude financial execution. Keep consumer protection, legal scope, pricing and partner approvals unresolved.

Keep future paid placement distinguishable from organic results and subject to separate policy and disclosure decisions.

Record proposals only in a decision register. No live ledger, payment, investment, monetary entitlement or balance changes are authorized.

**AT-MF-191** An invented premium field in a profile has no effect on search rank or hiring recommendations.

Founder and counsel • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-165   /   Metrics analytics events privacy minimization   •   p. 229

Target • Excluded     /     Evidence • docs/evidence/MF-191     /     Record • FEATURE_TRACKER.csv

## MF-192 — Production Companion full expense OCR

Enterprise and rights • T297 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E07 / E09 — Preserve the broader concept for future evaluation without bundling regulated or high-volume features into the hiring pilot.

Assess local receipt extraction, processor permissions, accuracy and retention using synthetic receipts if this module is commissioned.

Collect decision prerequisites in a separate proposal with scope, jurisdiction, data handling, responsible reviewer and withdrawal plan.

**AT-MF-192** A receipt upload in the current scope reaches no OCR vendor. No extracted amount can become an approved expense automatically.

Founder and specialist • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-154   /   Expense anomaly flag as review not fraud verdict   •   p. 218

Target • Excluded     /     Evidence • docs/evidence/MF-192     /     Record • FEATURE_TRACKER.csv

## MF-193 — GST invoice controls and vendor payouts

Enterprise and rights • T298 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E07 / E09 — Preserve the broader concept for future evaluation without bundling regulated or high-volume features into the hiring pilot.

Separate invoice validation, accounting and payout approvals. Review GST treatment and authorized providers before an implementation request.

Collect decision prerequisites in a separate proposal with scope, jurisdiction, data handling, responsible reviewer and withdrawal plan.

**AT-MF-193** A nonfinancial estimate cannot generate a tax invoice number or initiate a vendor payout.

Founder and specialist • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-199   /   Revenue disbursement reconciliation and audit   •   p. 263

Target • Excluded     /     Evidence • docs/evidence/MF-193     /     Record • FEATURE_TRACKER.csv

## MF-194 — Institution campus mass placements

Enterprise and rights • T299 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E07 / E09 — Preserve the broader concept for future evaluation without bundling regulated or high-volume features into the hiring pilot.

Require institutional authority, participant opt-in and age safeguards before any bulk placement integration.

Collect decision prerequisites in a separate proposal with scope, jurisdiction, data handling, responsible reviewer and withdrawal plan.

**AT-MF-194** A campus administrator cannot import an enrollment file or browse students’ private application history.

Founder and specialist • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-099   /   Mass audition enterprise backlog   •   p. 163

Target • Excluded     /     Evidence • docs/evidence/MF-194     /     Record • FEATURE_TRACKER.csv

## MF-195 — Enterprise mass auditions VFX workforce

Enterprise and rights • T300 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E07 / E09 — Preserve the broader concept for future evaluation without bundling regulated or high-volume features into the hiring pilot.

Define multi-evaluator conflicts, workload, fair selection and capacity limits before high-volume workforce tools.

Collect decision prerequisites in a separate proposal with scope, jurisdiction, data handling, responsible reviewer and withdrawal plan.

**AT-MF-195** A studio cannot bypass normal per-role controls with a bulk invitation or automated elimination request.

Founder and specialist • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-099   /   Mass audition enterprise backlog   •   p. 163

Target • Excluded     /     Evidence • docs/evidence/MF-195     /     Record • FEATURE_TRACKER.csv

## MF-196 — OTT/festival one-click rights package

Enterprise and rights • T301 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E07 / E09 — Preserve the broader concept for future evaluation without bundling regulated or high-volume features into the hiring pilot.

Require a documented rights chain, delivery specification and recipient-specific export authorization for festival or OTT submission.

Collect decision prerequisites in a separate proposal with scope, jurisdiction, data handling, responsible reviewer and withdrawal plan.

**AT-MF-196** Access to the project dashboard grants no right to transmit a film or contract to a distributor.

Founder and specialist • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-144   /   EPK and chain-of-title export later   •   p. 208

Target • Excluded     /     Evidence • docs/evidence/MF-196     /     Record • FEATURE_TRACKER.csv

## MF-197 — Ticketed watch parties and distribution

Enterprise and rights • T302 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E07 / E09 — Preserve the broader concept for future evaluation without bundling regulated or high-volume features into the hiring pilot.

Review performance, playback, territory, age, refund and payment rights separately before any paid group screening.

Collect decision prerequisites in a separate proposal with scope, jurisdiction, data handling, responsible reviewer and withdrawal plan.

**AT-MF-197** A ticket-shaped URL cannot unlock a protected video or present a paid playback offer.

Founder and specialist • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-078   /   Watch parties and OTT handoff future feature   •   p. 142

Target • Excluded     /     Evidence • docs/evidence/MF-197     /     Record • FEATURE_TRACKER.csv

## MF-198 — Multi-jurisdiction financial compliance

Enterprise and rights • T303 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E07 / E09 — Preserve the broader concept for future evaluation without bundling regulated or high-volume features into the hiring pilot.

Maintain a proposed market-by-product register with responsible counsel and effective date. Language selection never implies market approval.

Collect decision prerequisites in a separate proposal with scope, jurisdiction, data handling, responsible reviewer and withdrawal plan.

**AT-MF-198** Switching currency, locale or country in a fixture cannot turn on financial services.

Founder and specialist • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-187   /   Investment eligibility and SEBI review   •   p. 251

Target • Excluded     /     Evidence • docs/evidence/MF-198     /     Record • FEATURE_TRACKER.csv

## MF-199 — Revenue disbursement reconciliation and audit

Enterprise and rights • T304 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E07 / E09 — Preserve the broader concept for future evaluation without bundling regulated or high-volume features into the hiring pilot.

Require independent reconciliation, immutable adjustments and approved payment partner evidence before any disbursement engineering.

Collect decision prerequisites in a separate proposal with scope, jurisdiction, data handling, responsible reviewer and withdrawal plan.

**AT-MF-199** Duplicate revenue references in a planning example have no operational effect. No settlement worker exists in the release.

Founder and specialist • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-188   /   Revenue share and recoupment waterfall   •   p. 252

Target • Excluded     /     Evidence • docs/evidence/MF-199     /     Record • FEATURE_TRACKER.csv

## MF-200 — Film project IP acquisition mechanisms

Enterprise and rights • T305 • Excluded • DEFERRED • team phase 3-5 / Deferred / High

E07 / E09 — Preserve the broader concept for future evaluation without bundling regulated or high-volume features into the hiring pilot.

Separate a listing, negotiation and formal transfer of IP. Define rights, territory, duration and signatory review before designing acquisition.

Collect decision prerequisites in a separate proposal with scope, jurisdiction, data handling, responsible reviewer and withdrawal plan.

**AT-MF-200** Accepting a crew offer or uploading a script does not execute a project acquisition, transfer title or publish a rights listing.

Founder and specialist • No component selected • NOT RUN

Verify absence in the current product. Do not introduce a feature implementation, provider account or real transaction for this scenario.

Related requirement — MF-144   /   EPK and chain-of-title export later   •   p. 208

Target • Excluded     /     Evidence • docs/evidence/MF-200     /     Record • FEATURE_TRACKER.csv