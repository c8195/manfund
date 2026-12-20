The reported handle dead-end is repaired. This review covers the current local authentication and onboarding workflow through the existing B05 workspace. It preserves the user's intervening implementation.

The specification references are MASTER.md MF-007, MF-008 and MF-011. Public source research used [XState](https://github.com/statelyai/xstate/tree/0ed06b2dd3dfeb268892ce16b0066a81cab587ee) and the [official Next.js authentication guide](https://nextjs.org/docs/app/guides/authentication). The XState persistence example restores actor state and orders durable writes. The existing installed XState v5 engine and PostgreSQL records remain in use. No MongoDB dependency, new state framework or upstream development API was introduced. Instagram and Facebook's private implementations were not inspected.

| Server state | Current screen | Attempt to jump ahead |
|---|---|---|
| No authenticated account | Sign in or register | Return to login |
| Email pending | Email verification | Return to email step |
| Phone pending | Phone verification | Return to phone step |
| Consent pending | Required age and consent | Return to consent step |
| Verified, no handle | Craft, optional metadata, handle | Return to onboarding |
| Handle reserved, no profile | Profile creation | Return to profile creation, including from the completed handle URL |
| Ready | Existing B05 workspace | API ownership and permission checks still apply |

Public profiles, help, safety and the existing development sandbox retain their existing public/recovery behavior. Navigation redirects supplement the server authorization boundary.

The handle page previously recovered its handle from profile/me, which can return 404 before a profile exists. It now uses server-authoritative authentication state. Successful reservation advances immediately to profile/edit. A reservation-conflict recovery refreshes server state. The NEEDS_PROFILE route policy no longer permits reopening the reservation screen.

The wizard restores its current substep from persisted completion and skip records. Languages and goals start empty and offer explicit skips. Required craft starts unselected, and the API rejects unknown or empty catalogue IDs. Skipping metadata never grants a role or capability. A previously reserved handle completes its milestone and does not need a second reservation.

The regression tests cover the original failure, optional skips, required craft, URL changes, reload recovery and progression into the existing workspace at desktop and mobile widths. Reload tests use DOM readiness and explicit heading/value assertions instead of assuming the network becomes idle.

Exact observed commands and source hashes are recorded in docs/evidence/B05-onboarding-recovery.json. Hosted CI/publication are deferred by user instruction. Live-provider and separate clean Windows results remain unverified. Local synthetic results do not establish production-provider readiness.

Tracker cleanup replaces stale next actions while preserving master requirement IDs and historical evidence. Rollback reverses this repair selectively. No migration or dependency upgrade was introduced by this repair, and preexisting user changes remain intact.
