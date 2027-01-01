# What MAN-FUND should prove

A filmmaker with no prior credits posts a verified role. A newcomer outside that filmmaker’s circle applies, demonstrates skill, negotiates a real offer and reaches a protected dashboard with a first assignment. This is the smallest complete demonstration of the founder’s promise. A profile count cannot tell us if that happened.

## Tools to evaluate first

| Job | First candidate | Why it belongs on the shortlist |
|---|---|---|
| Product and hiring | Django, PostgreSQL, Frappe HR trial | Keep one authoritative hiring record. Reuse existing interview and scheduling workflows if isolation tests pass. |
| Login and teams | Keycloak, OpenID Connect | Centralize account recovery, MFA and linked identity providers. Keep individual project decisions in MAN-FUND. |
| Media and test services | Uppy, Floci, Mailpit, ClamAV, FFmpeg | Resume phone uploads and test queues and communication locally without using real identities. |
| Skill checks and signing | Moodle, Safe Exam Browser, Documenso | Evaluate one narrow integration at a time. Each addresses only part of the complete protected workflow. |
| Later production and community | Kitsu, ERPNext, Discourse, pretix | Trial existing products for specialist tasks after the first hire works. |

**Decision for review.** Start with one web application and a separate worker for risky or slow files. Benchmark existing recruiting software before designing custom substitutes. Keep only the components that remove work without fragmenting permissions. The pilot hardware and small operations team make running every candidate suite simultaneously a poor starting assumption.

## The three feasibility tests that come first

1. **Can someone complete real verification at no charge?** Prove access to Indian phone delivery, government document validation, a live camera check and face matching under acceptable data terms. A sandbox success is useful local evidence. It cannot enable a real offer.
2. **Can a confidential task stay protected on actual devices?** Test an enrolled phone and computer, a failed check and an ordinary browser. Permit standard onboarding on supported browsers. Limit confidential operations to proven environments. The early pilot must offer equivalent material or a controlled session if a phone cannot participate.
3. **Will an actual team hire through the full process?** Compare a prior hire with the new process, log interruptions and recruit beyond the founder’s immediate circle. If teams still take offers off-platform, examine delay, privacy, confusing steps and perceived value before adding new modules.

## Reading the evidence

Research snapshot dated 16 December 2026. The first-party links throughout this pack support specific capabilities, licences or constraints. Commercial product pages describe their own products. They cannot establish conversion, willingness to pay or feature parity. Repository inspection here means public documentation and licence review, not an audit of every file, deployment or security test. The shortlist is intentionally selective. A public app or a GitHub clone does not grant permission to reuse proprietary code, branding, data or media.

**Local evidence.** The working folder had no MAN-FUND application checkout to adopt. The supplied material consisted of four references and the founder’s narrative. This review did not search unrelated private folders or accounts for code. Hardware observations and the Docker setup gap appear in the implementation plan.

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

## Suggested reading order

Read the business requirements for agreed decisions, the film study for the actor and crew experience, and the reuse and trust chapters for sourcing constraints. The architecture, expansion register and implementation plan turn those findings into proposed work. The planning archive also includes an editable tracker, entity diagram source, a master prompt and a clean-session handoff.


# Business requirements and decisions

MAN-FUND aims to give newcomers a fair chance to find film work, even without industry contacts. Filmmakers should be able to find people they trust and manage a production with them. MAN-FUND will launch in India in English and expand to more languages and markets later.

## In scope

## First release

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

## Documents and research

The current work covers requirements and research before development. Compare existing products and reusable code against the needs of a self-funded launch. Check licences, costs and security before recommending tools or an architecture.

The requested documents include a master prompt, research with sources, business requirements, architecture and data diagrams, and a phased implementation guide with setup steps and tests.

## Development and handoff

Codex will handle initial development after the founder approves the plan and requests implementation. Developers will take over later. A new developer or Codex session should be able to resume from the project folder without the original chat.

Keep a local context file and feature tracker with decisions, completed work, open issues, the last tested checkpoint and the next task. Developer notes should explain setup, reused components and licences, changes to each module, compatibility and test results.

## Deferred

**Credit system.** Revisit when the founder is ready to define how credits work. The agreed hiring and identity checks remain unchanged.

**Pilot measurement period.** The founder will decide on timing after reviewing the research and implementation plan. The 60% success criterion stands.

## Open for review after the report

- What counts as a qualifying skill assessment for each role?

- When should MAN-FUND delete evidence from an abandoned check that never produced a result?

- How should MAN-FUND verify professional credits?

- How should verification badges, donations and rewards work?

## How to read this baseline

The founder’s choices govern the first release. Wider platform items remain in view for architecture and later phases. The research, controls, delivery sequence and examples in the other files are proposals unless repeated here as decisions. Review open items together after reading. No date, paid provider, monthly cost above zero or application build is approved.

[Editable decision brief](https://chatgpt.com/space/page_6ea712d8b0c081919c599b9dcc9d8564)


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


# Reuse register for MAN-FUND

**Recommendation.** Adopt small libraries inside the app. Evaluate existing business software through its documented interfaces with synthetic projects. Keep the external application that actually removes the most work, and reject a dependency that requires a second source of hiring decisions or more support than the pilot team can provide. This is a source review, not a claim that an integration has passed testing. All choices below are proposals.

## Where an existing product can carry the first release

### Hiring and configurable interviews

Use [Frappe HR](https://github.com/frappe/hrms) as the first hiring integration to evaluate. Its [recruitment workflow](https://docs.frappe.io/hr/recruitment) already connects openings, applicants, interviews, offers, appointment letters and onboarding. Use the [Frappe REST API](https://docs.frappe.io/framework/user/en/api/rest) from the server. Keep its administrative screens private. A verified filmmaker publishes through MAN-FUND, which creates an opening in the recruitment service. Synchronize interview rounds, panel feedback and scheduling by opaque IDs. Let MAN-FUND authorize every release of an offer or Vault permission. A volunteer or freelance engagement must not automatically create a payroll employee.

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

**Children.** [DPDP Act §§2(f) and 9](https://www.meity.gov.in/static/uploads/2024/02/Digital-Personal-Data-Protection-Act-2023.pdf#page=8) define a child as under 18 and address verifiable parental consent, harmful processing, tracking, behavioural monitoring and targeted advertising. [Rule 10 and the Fourth Schedule](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf#page=27) set conditions and limited exceptions. A student account does not automatically qualify. An adult-only pilot is a possible simplification. Before admitting minors, review age assurance, guardian authority, casting safeguards, private messaging and employment restrictions. Parental consent alone cannot justify every monitoring feature.

**Incidents.** [CERT-In’s directions, clauses ii–iv](https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf#page=2) address specified incidents within six hours of notice, an incident contact and 180 days of ICT logs for covered entities. Confirm scope and location requirements, with an India-based log copy as a conservative design. Under [DPDP Rule 7](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf#page=26), once operative, affected people and the Board receive initial breach notices without delay. The detailed Board update normally follows within 72 hours of awareness. Drill both clocks. Keep secrets, sensitive images and message bodies out of security logs.

## Login, permissions and the cost of verification

Use one identity service with a distinct, short-lived Vault session. [Keycloak](https://github.com/keycloak/keycloak) offers an Apache-2.0 candidate for [social identity linking, authenticator codes and passkeys](https://www.keycloak.org/docs/latest/server_admin/index.html). Confirm ownership before linking a second login. Save progress on the server, recheck permission after login and resume only the correct account’s draft. Require explicit reconfirmation before replaying any offer or contract action.

- [WebAuthn](https://www.w3.org/TR/webauthn-3/) can confirm local user verification. A PIN or biometric may unlock the credential. MAN-FUND receives a signed response while the fingerprint stays on the device. This cannot establish worksite attendance. Evaluate any location or selfie attendance proposal separately.
- [NIST authentication guidance](https://pages.nist.gov/800-63-4/sp800-63b.html) excludes email as an out-of-band authenticator and restricts telephone-based authentication. Use email and SMS for contact verification and alerts. Prefer a passkey for sensitive actions and evaluate an authenticator app plus password as a fallback. Do not let account recovery bypass Vault checks.
- [CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS) governs browser cross-origin access. [Check authorization on every request](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html), including file previews, search snippets, notifications, exports and background jobs. Deny access unless current membership and specific permissions allow it. Protect cookie sessions against cross-site requests.

[TRAI’s guidance](https://www.trai.gov.in/advice-to-senders) covers bulk OTP senders. Budget for principal entity registration, approved headers, content templates, identifiers and applicable consent requirements. [AWS India routes](https://docs.aws.amazon.com/sms-voice/latest/userguide/registrations-sms-senderid-india-routes.html) distinguish local DLT routes from the more expensive international default. Confirm the route before a live test.

[MSG91’s India price table](https://msg91.com/in/pricing/otp) shows ₹1,250 for 5,000 OTP messages at ₹0.25 each before applicable tax. For 1,000 users averaging 1.3 messages, consumption at that rate is ₹325, while purchasing that package costs ₹1,250. This illustration excludes registration and other fees. [AWS pricing](https://aws.amazon.com/rekognition/pricing/) meters liveness checks separately from other analysis. Get a Mumbai quote covering retries, document verification and manual reviews. Local simulations can use fictitious IDs, a test mailbox and simulated codes. They establish neither live identity assurance nor free delivery.

## What a protected browser can enforce

[Safe Exam Browser](https://safeexambrowser.org/download_en.html) is an installed kiosk client for Windows, macOS and iOS. Its current list omits Android and Linux. The [Windows source](https://github.com/SafeExamBrowser/seb-win-refactoring) uses MPL-2.0. Test the unmodified client first. Confirm commercial suitability, distribution terms and support separately. Its [configuration check](https://safeexambrowser.org/developer/seb-config-key.html) can help a compatible server verify the client settings. It cannot certify an entire personal device.

Test sign-in before committing. [Google may reject embedded login](https://developers.google.com/identity/protocols/oauth2/native-app). Try signing in through a supported system browser, then exchanging a short-lived, single-use handoff tied to the candidate, project and approved client. Recheck identity inside the protected session. Test passkeys, accessible input, conferencing and camera requirements on actual devices. Keep only permitted basic functions available on an unsupported device. Show how to get help without exposing the project.

[Android’s native secure window flag](https://developer.android.com/security/fraud-prevention/activities) restricts screenshots and insecure displays with documented limitations. [Apple’s screenshot notification](https://developer.apple.com/documentation/uikit/uiapplication/userdidtakescreenshotnotification) arrives after capture. [FairPlay video protection](https://developer.apple.com/documentation/uikit/uiscreen/iscaptured) has distinct audio limitations. [Encrypted Media Extensions](https://www.w3.org/TR/encrypted-media/) provides a browser interface to encrypted playback. It supplies neither a complete DRM service nor controls for PDF scripts. Even [managed desktops with watermarking](https://learn.microsoft.com/en-us/windows-365/enterprise/watermarking) cannot prevent another camera photographing a screen. Promise restricted access, traceable previews and tested capture controls only on supported clients.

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

**Proposed architecture.** One Django application owns the business rules. Run background processing in separate workers with narrower credentials. PostgreSQL stores decisions and relationships. A private object store holds assets. An identity service authenticates the account. This keeps acceptance, authorization and onboarding consistent while permitting independent replacement of verification, media and assessment products.

## One editor, two productions

A filmmaker posts an editor role at ₹5,000–₹8,000 per day. A newcomer uses verified educational evidence and a submitted editing assessment. An expert decision is late. MAN-FUND timestamps the application as provisional. The filmmaker may review it, but a final offer waits for qualification, a ready Vault and a valid government ID and live selfie result. The parties negotiate ₹4,500 per day. The candidate sees that alongside the original range, accepts outside the Vault and starts onboarding. Production B can see the reusable qualification with permission. It cannot see Production A’s clip, feedback, pay or membership.

## Stack decision and alternatives

| Layer | Proposed choice and evidence | Alternative and switching rule |
|---|---|---|
| Web and API | [Django](https://github.com/django/django) with a supported LTS patch, [HTMX](https://github.com/bigskysoftware/htmx) for small interactions, [Django REST Framework](https://github.com/encode/django-rest-framework) for stable APIs. Server-render ordinary pages. | Add an isolated React component for the graph or rich audition timeline. Avoid a second app state model until offline or interaction testing justifies it. |
| Identity | [Keycloak](https://www.keycloak.org/docs/latest/server_admin/) via OpenID Connect, groups, linked accounts, OTP and WebAuthn. Retain only a stable issuer and subject mapping in the app. | Managed identity if the provider satisfies data and MFA needs at the approved cost. [Supabase](https://supabase.com/pricing) is a comparison for managed SQL, auth and storage. Validate feature and quota differences. |
| Transactions | PostgreSQL with constraints, migrations and [row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html). Consider [PostGIS](https://postgis.net/) for later location search. | Avoid a second document database for the pilot. Role-specific fields use validated, versioned JSON alongside typed core fields. |
| Jobs | A transactional outbox and one worker initially. Evaluate [Celery](https://github.com/celery/celery) with [Valkey](https://github.com/valkey-io/valkey) only after a compatibility and queue recovery test. | A separate queue becomes valuable when slow video processing delays notifications. Split resource limits and priorities first. |
| Storage | Private S3-compatible buckets. [Floci](https://github.com/floci-io/floci) emulates AWS locally. Verify S3 and queue semantics against the real service before a live promotion. | Evaluate Cloudflare R2 for authorized derivatives. Never equate API similarity with equal key management, retention or residency. |
| Operations | [Django deployment checks](https://docs.djangoproject.com/en/5.2/howto/deployment/checklist/), reverse proxy with TLS, structured logs, health checks, restore tests and [Turnstile](https://developers.cloudflare.com/turnstile/plans/) for selected public abuse risks. | Add managed edge services once a real host, domain, origin controls and usage budget are established. No proxy replaces account checks. |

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
| POST /v1/listings/{id}/applications | Validate actor, listing version, eligibility evidence and deadline. Stamp provisional or eligible. | Same idempotency key returns the original receipt. Closed posting rejects a new submission. |
| POST /v1/rooms/{id}/sessions | Check assigned candidate, consent, material label, supported lockdown session and expiry. | Deny unsupported access. Return an alternative request path without disclosing the asset. |
| POST /v1/applications/{id}/offers | Lock vacancy, confirm issuing permission, eligible route, ID and selfie check, verified project, Vault and deadline. | Missing checks return a safe reason and pending state. Never expose provider evidence. |
| POST /v1/offers/{id}/accept | Check addressee, version, current offer and terms. Save original range and negotiated amount. | Reject stale versions. Repeating after lost response returns the same engagement. |
| POST /v1/engagements/{id}/steps | Validate each prerequisite against the server. Stamp versioned consent and membership. | Refusal or interruption stays pending. Expiry returns to filmmaker. Reject attempts to skip steps. |
| GET /v1/search | Filter by membership and purpose before ranking, counting and highlighting results. | On authorization uncertainty omit results. Revocation invalidates suggestions, caches and previews. |

## State transitions that need explicit tests

**Publication.** Draft → submitted → evidence review → verified → published → paused, filled or closed. Corrections return to draft. A material change to ownership, terms or evidence triggers review. Keep the prior offer snapshot unchanged.

**Candidate.** Applied or provisional → screened → rounds → selected → negotiating → offer issued → accepted → onboarding → ready. Allow withdrawal, rejection with feedback and a new offer version. A declined offer can close or return to negotiation by mutual choice. A pending expert decision must not erase the original application date.

**Access.** Invited → authenticated → disclosures reviewed → consent recorded → device checked → role assigned → limited dashboard → first responsibility acknowledged. Only onboarded, permitted members can request restricted operations. Treat confidential work as a fresh access decision on every request. Expired onboarding is sent to the owner. No automatic cancellation.

**Reliability.** Use one transactional outbox row per domain event, an idempotent consumer and bounded retries with a dead-letter queue. Authenticate external callbacks, check event IDs and reject stale state changes. Use additive fields, expand and backfill before switching readers, preserve the prior API version during migration, and prove rollback with a restored snapshot.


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


# Implementation plan and setup

**Status.** Proposed engineering plan for review. Nothing has been installed or deployed for MAN-FUND. All checks below are future acceptance criteria. Review the evidence and unresolved decisions together before authorizing code. No time limit for the pilot is assumed.

## Practical cost boundary

The target is zero additional monthly cash before funding. Existing equipment, connectivity, electricity, reviewer time and operator effort still have costs. Keep three columns in the operating ledger for cash paid, free quota consumed and contributed hours. Do not register paid accounts or rely on expiring credits to maintain identity or media access.

| Service | Local demonstration | Live pilot decision |
|---|---|---|
| Compute and storage | Private local database, files and Floci. Use synthetic records. | [AWS Free Tier](https://aws.amazon.com/free/free-tier-faqs/) offers eligible new accounts a time-limited route of up to six months. Recheck expiration, eligibility and deletion before use. A workstation is not the public host. |
| Data and media | Use sample media and the genuine upload worker. | [R2 Standard](https://developers.cloudflare.com/r2/pricing/) lists 10 GB-month, 1 million Class A and 10 million Class B operations per month free. Verify location, billing, encryption and restore expectations. [Supabase Free](https://supabase.com/pricing) lists 500 MB database and 1 GB file storage. These are different resources. |
| Email and phone | Use [Mailpit](https://github.com/axllent/mailpit) and simulated delivery receipts in a test-only environment. | [SES](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html) needs production access for general recipients. [Firebase phone authentication](https://firebase.google.com/docs/auth/limits) lists billing-plan requirements. Confirm Indian route and SMS costs before inviting users. |
| ID and protected operations | Synthetic pass, fail, appeal and outage fixtures. Use a real compatibility test with dummy media. | Require an authorized document checker, liveness and matching terms, compatible client and working appeal team. No free end-to-end combination verified. |
| AI and staffing | Deterministic scoring and manual review baseline. Run local inference separately if capacity allows. | Count minutes per review and retry. No assumed free API, expert labor or AI approval. |

**Storage scenario, not a quota promise.** At 100 people × 2 clips × 25 MB the source files use 5 GB decimal. One derivative of equal size brings that to 10 GB. Another complete copy reaches 20 GB. At 1,000 people the same assumptions yield 200 GB before logs and per-viewer files. Use resumable uploads, capped preview lengths and short-lived derivatives. Model each vendor’s own retention, request and delivery charges independently. At 80% of any proposed allowance alert the operator. At a hard cap stop new large uploads and keep deletion and safety reports available.

**Staff scenario.** Fifty expert submissions at 15 minutes each require 12.5 hours before appeals. One hundred users averaging 1.3 texts require 130 sends. At the illustrative MSG91 unit rate in the trust study that is ₹32.50 consumption, not a purchasable pack. Track provider minimums, tax, training, backup, domain and support separately. If a required service cannot be obtained at zero cash, keep the affected workflow local, report the live gap and seek a documented partnership or later funding. Never count it as a completed pilot hire.

## Setup sequence after authorization

Local review found Windows, four logical processors, about 13.9 GiB RAM and about 186 GiB free on C at inspection. Docker CLI 29.9.3 was present. The Compose command was unavailable and the default engine pipe did not respond. This is a snapshot. Recheck on the intended development machine. Keep one specialist suite active at a time.

1. **Inventory.** Record OS, CPU, RAM, disk, virtualization and free ports. Run `git --version`, `docker version` and `docker compose version`. Expect both client and server versions. If absent, choose an approved Linux environment or [supported Compose installation](https://docs.docker.com/compose/install/) after checking [Docker licensing](https://www.docker.com/pricing/faq/). Verify a disposable container starts and stops. Do not expose the daemon publicly.
2. **Create the source layout.** After approval initialize a private repository with app, workers, infra, tests, fixtures, docs and decisions directories. Commit a dependency lock, pinned image digests, licence inventory, environment example and local runbook. No real secrets, government IDs or production footage in Git.
3. **Prepare isolation.** Use local test credentials and separate development, staging and live issuers, buckets, database roles and keys. Bind local services to loopback by default. Use a controlled HTTPS origin for real phone checks. Deny live SMS, payments and provider callbacks from test profiles. Reject test issuers or verification flags at production startup.
4. **Bring up dependencies.** Proposed Compose service names are db, identity, mail, aws, web and worker. The Compose file and seed command are future deliverables. Validate with `docker compose config --quiet`. Start `docker compose up -d db identity mail aws`. Check health, databases and restricted service users. Configure test OpenID clients, exact callback URLs, MFA and isolated project groups.
5. **Initialize data.** Build the locked web and worker images. Run `docker compose run --rm web python manage.py migrate` then the proposed `python manage.py seed_demo` inside the web container. Seed two unrelated productions, one dual-role account, an invited editor, a newcomer, a conflicted reviewer, an officer and an unauthorized support account. Record the schema version and a restorable seed snapshot.
6. **Start and inspect.** Run `docker compose up -d web worker` and `docker compose ps`. Expect a health response without private details. Open test mail, authenticate, upload a cleared sample and confirm it remains private until processed. Verify the callback and job retry ledger. Exercise all service substitutes with failure as well as success.
7. **Verify and reproduce.** Run the proposed test suite via `docker compose run --rm web pytest -q`. Exercise browser tests with a locked test runner and real devices for camera or lockdown claims. Run `python manage.py check --deploy` against staging settings. Restore a backup into a clean isolated instance and compare counts, hashes and revoked access. Have a second person reproduce the setup from the runbook.

## Delivery order and exit evidence

Each stage produces a working checkpoint. No calendar estimate is committed. Start with the most uncertain dependencies. Codex prepares implementation and evidence after approval. The founder owns adoption and release decisions. Named specialists must confirm legal, creative and operational matters.

| Stage | Work and dependencies | Evidence required to advance |
|---|---|---|
| P0 • Feasibility | Review licences and data handling. Test ID, SMS, signing and protected browsers separately. Compare Frappe HR against the editor scenario. | Provider and permissions matrix, installation measurements, two-production isolation results and exact unsupported cases. Keep live-disabled features visible in the tracker. |
| P1 • Foundation | Establish the repository, identity broker, PostgreSQL, migrations, scoped grants, consent, audit, test email, storage and job recovery. | Reproducible local setup, second-user denial, role revocation and restore evidence. |
| P2 • Profiles and trust | Build onboarding tour, profile forms, project evidence, portfolio processing, manual review, identity checks, self-service status and appeal queues. | First-time filmmaker and newcomer qualify with no existing credits. No unauthorized ID access. Test expiry with a simulated clock. |
| P3 • Recruitment | Publish, search, save, apply, hold interviews, message, moderate, produce feedback and notify. Integrate selected recruitment service through a restricted adapter. | Candidate and reviewer timelines reconcile. Interrupted phone submission resumes once. No hidden data in search or mail. |
| P4 • Assessments | Add reusable rubrics, objective results, expert sign-off, AI drafts, provisional applications and protected rooms. Depends on P0 client findings. | Confidential files inaccessible to ordinary clients. Unsupported-device alternatives and reviewer backlog preserve fair eligibility. |
| P5 • Offer and onboarding | Add Vault creation, negotiated terms, verification checks, acceptance, agreements, consent, step-up, team roles and initial responsibilities. | One acceptance, distinct onboarding state, eight steps and expired-deadline resolution demonstrated on phone and computer. |
| P6 • Hardening | Separate staging, test migration and rollback, access, storage lifecycle, accessibility, outages, rate limits and operational reports. | Founder plus reviewer inspect evidence. Severe privacy defects, missing controls and unapproved real data flows prevent affected live use. |
| P7 • Controlled pilot | Enrol 50–100 people across 5–10 productions, train officers, verify contact and incident routes, monitor cash and outcomes. | Distinct verified production count, onboarding evidence, reasons for non-completion, support hours and cost ledger. Apply the agreed 60% threshold. |
| P8 • Expansion | After pilot review, prioritize marketplace, events and community, fuller production operations and later enterprise integrations separately. | A named need, consent and licensing review, isolated test and adoption measure for each module. Money and credit decisions remain separate. |

## Operational acceptance tests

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

**Scale tests.** Proposed lab steps are 10, 25 and 50 concurrent sessions on 100 test users, then 100 and 250 sessions with 1,000 and 10,000 synthetic profiles. Use a mix of search, read, application writes and separate upload tests. Initial targets for discussion are p95 under one second for normal reads, under two seconds for ordinary writes and fewer than 1% unexpected errors, excluding third-party and media processing durations. Record those separately. Zero cross-project data leaks are acceptable. Add indexes, pool connections and isolate media workers first. Scale web replicas behind a balancer only after measuring saturation. Test point-in-time restore and define cash-backed recovery objectives before increasing exposure.

**Developer notes per checkpoint.** Save changed files, upstream versions, reasons for adaptations, schema change, API compatibility, settings, run commands, passing and failing test IDs, reviewed screen or output, operational cost and safe rollback. Finish with an exact next action and open blockers. Never label a planned test as passed.


# Review decisions and scope coverage

This is one consolidated review list. No answer is needed to read or assess this report. The baseline in chapter 2 prevails over proposals below.

## Decisions to revisit together

| Decision | Working proposal | Evidence needed before adoption |
|---|---|---|
| Pilot measurement period | Deferred by founder. Capture timestamps now and set a window before interpreting a final result. | Production schedules and funnel data. Do not declare success on a selective subset. |
| Credit system | Deferred. Preserve contribution evidence independently of points or payment. | Founder’s concept and anti-gaming review. |
| Skill eligibility | Calibrate the proposed 5/6 rubric with independent expert review. | Compare repeat ratings, appeals and different skill types. Revise before qualification. |
| Abandoned uploads | Purge incomplete verification objects after a short disclosed inactivity window. Consider 24 hours as a test configuration only. | Confirm provider deletion, legal basis and whether an appeal case exists. |
| Identity retention | Keep the chosen successful deletion and seven-day failure policy as requirements. Resolve provider and statutory conflicts before live intake. | Written review, signed handling terms and deletion tests including backups. |
| Credit and badge evidence | Distinguish identity, role, skill and contribution. Show issuer, scope, time and a correction route. | Validate with two contributors to the same film. No reward economy assumed. |
| Moderation and access | Quarantine immediately, then review permanent sanctions. Limit access to assigned cases and do not silently read all messages. | Founder review of the original automatic-ban request, appeal policy, false positives and reporting duties. |
| Minors, biometrics and signing | Run an adults-only pilot initially as a proposal. Confirm a lawful, accessible signing and identity process for each engagement type. | Local professional review and vendor tests. Do not assume an electronic acceptance replaces every required document. |
| Funding and pricing | Keep first release independent of escrow, personal investment, donations and ticket settlements. | Separate specialist review, provider eligibility, unit economics and express scope approval. |

## Coverage of the founder’s prompt

| Input | First release evidence and test | Later scope or dependency |
|---|---|---|
| 1 • Authentication, sessions and authorization | Chapters 5–6 and T01, T07, T11. Linked login, MFA, authorization, audit, drafts and recovery. | Device authentication, provider selection, abuse and accessibility trials. |
| 2 • Roles, first visit and profile | Chapters 2–3 and P2. Role-specific fields, skill templates and protected views. | Give new users a skippable tour, inline help, FAQ and contact. Returning users resume work. Profile settings control name, handle, photo, bio, links, discoverability and alerts. |
| 3 • Social and Q&A | Reporting and controlled application messages first. | Chapter 7 covers following, messaging, upvotes, downvotes, moderation and notification settings. |
| 4 • Media and safety | Chapters 5–6 and T06. Isolated intake, metadata handling, integrity, access and viewer-specific marks. | Format coverage, false positives, audio handling and independent security review remain open. |
| 5 • Events, film information and AI | AI drafting under human review. | Chapters 4 and 7 cover RSVP, capacity, ticketing, Discord patterns, movie feeds, fan clubs and rights. |
| 6 • Requirements and listings | Recruitment displays pay. Verified applicants retain control over contact sharing. | Marketplace rates stay private. Add availability and structured enquiries with no payment handling. |
| 7 • Universal search | T07 covers filters, visibility and revocation. | Extend one permission model to each new entity type and add translated indexes when justified. |
| 8 • Hiring and Studio Vault | Chapters 2, 5, 6 and 8. Provisional entry, offer, confidential tests, onboarding and deadlines. | Full production controls, graph, monitoring, expenses, attendance, reports and rights follow after evidence. |
| Continuity and reuse | Chapters 4 and 8, tracker, master prompt, handoff and editable diagram. | Pin releases and write adoption decisions only after authorized trials. |

## Interface and quality criteria

Make the current role and project visible on every privileged screen. For applicants, lead with the next action and reason for any hold. For owners, lead with openings, eligible decisions, deadlines and missing verification. For reviewers, show assigned cases and expiry. For new members, show the next onboarding step, their team and first responsibility. Put price range and final terms side by side.

Use keyboard focus, accessible labels, high contrast, reduced motion, captions and non-color status cues. Target [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/). Plan English copy in translation catalogues using [Django internationalization](https://docs.djangoproject.com/en/5.2/topics/i18n/translation/). Test long names, Indian scripts in project data, phone layouts, screen readers, offline drafts and interrupted camera checks. Maintain a list alternative for every later interactive production graph.

## Recommendation for the first engineering review

Walk through one synthetic editor hire with the founder, a filmmaker, an expert and a trust officer. Include an expired invite, a negotiated rate below the published range, an unavailable reviewer, a revoked room and a successful phone onboarding. Record every point that requires manual support. Use these observations to finalize provider selection and scope before committing to deployment.
