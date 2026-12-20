B04 local processing and review

The local launcher schedules bounded, asynchronous quarantine processing every five seconds. It uses the restricted mf_processor role and locks one pending object with SKIP LOCKED. Hash mismatches and malware cannot publish. Scanner outages roll back and leave data private for retry. A pinned preloaded ClamAV image runs with no network, a read-only filesystem and bounded temporary storage. The existing isolated sharp normalizer strips metadata. The database commits derivative storage and portfolio eligibility together. Public views return approved derivatives only and retain account and safety-block checks.

Migration 0014 is forward-only and replayable. It adds derivative bytes, enforces portfolio/upload ownership, adds review history, and defines a narrowly authorized review function. Existing migrations are preserved. No credentials or default staff grants are introduced.

POST /api/v1/profile/badge/review accepts an ISSUE or REVOKE action and an existing caseId. Issuance also requires tier, scope, expiresAt and verificationSource. The server supplies the issuer and subject from the authenticated reviewer and assigned case. A current session-bound provider MFA assertion and unexpired matching officer grant are required. Self-review is denied. Only narrow disclosures are public. Expired and withdrawn claims disappear from public and owner projections. Credit systems, rewards and financial assurances remain outside this work.

The offline bundle now copies the pnpm content store with a consistent SQLite backup. This avoids dependence on missing registry tarballs. It includes the installed pinned Node runtime and its matching license. It includes non-ignored source awaiting commit. Private environment files are rejected. A separate health-client TypeScript configuration prevents unrelated parent-directory type packages from affecting restoration.

Local verification commands use the process environment recorded in docs/evidence/B04-completion.json. The scanner image must already be installed. The launcher never pulls images.

```powershell
pnpm lint
pnpm build
pnpm typecheck
pnpm test
pnpm test:integration
node db/docker-parity.mjs
node tools/local.mjs --studio-check
pnpm test:reproduce
node tools/offline-bundle.mjs verify 'C:\manfund-artifacts\B04-offline-20261220'
$env:MANFUND_OFFLINE_BUNDLE = 'C:\manfund-artifacts\B04-offline-20261220'
node --test tools/offline-bundle.integration.mjs
```

Hosted CI, live providers and a separate clean Windows VM remain unverified. The requirement matrix in docs/evidence/B01-B04-acceptance.csv distinguishes local evidence from those gates. B05 stays closed.

Rollback disables the local scheduler and new review route while keeping quarantine private. Reverse application changes selectively. Retain migration history and review events. Never reset the existing working tree. No dependency or lockfile update was required by this slice.

The final audit also retains MF-040 administrative taxonomy editing and video/showreel approval as incomplete acceptance work. See the tracker before starting another slice.
