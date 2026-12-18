# Session handoff

2026-12-18T19:01:39Z · main · Engineering · B01.2 BLOCKED · no active edit.
Last committed harness code 56b3a151ceb0a8c92f5f4468fa9610b389b5680e.
Trial base 4091b603ea29681a5368004f48ea141c1427fe6e plus temporary changes in DEVELOPER_NOTES.md#b012-candidate-trial.
AT-B01.2-CANDIDATE PASS only in export (29/29). No pins changed. Temporary cleanup blocked.
Checkpoint updates tracker, tests, reuse, compatibility, notes and handoff.
Preserve untracked CROSSWALK.csv, EARLIER.md, Model.mmd, SOURCES.csv and TEAM.txt.
MANIFEST.json covers the original seed. No product features or live approvals.

AT-B01.2-INVENTORY PASS. Frozen offline install using cached Corepack passed.
Toolchain 8/8, tracker 20/20, CSV validation PASS, full suite 28/28.
AT-B01.2-CLONE PASS at e8e9c85 on same host. AT-B01.2-LTS FAIL at 56b3a15.
First run node tools/check-lts.mjs. See DEVELOPER_NOTES.md#b012-recheck.
See DEVELOPER_NOTES.md#b012-inventory, docs/evidence/B01-toolchain.txt and docs/compatibility.md.
AT-B01.2 BLOCKED. Pinned Node 26.5.0 reports no LTS label. Docker processes and pipes
exist. User listed zero images. Isolation remains unverified. Existing PostgreSQL occupies 5432. Leave it untouched.
Broader AT-B01 and MF-169/179/180 NOT RUN. No live services or credentials.

Resume only B01.2. Inspect git status --short --branch, git log -3 --oneline, git diff,
git diff --cached and git diff 4091b60..HEAD. First recheck with the existing cache.

```powershell
$env:COREPACK_ENABLE_NETWORK='0'; $env:COREPACK_ENABLE_AUTO_PIN='0'; $env:COREPACK_DEFAULT_TO_LATEST='0'; $env:PNPM_CONFIG_OFFLINE='true'; $env:CI='true';
pnpm install --offline --frozen-lockfile --ignore-scripts && pnpm run check:tools
```

Next verify standalone Node 24.22.3 against dated official LTS and advisory evidence locally. Approval also needs isolated
runtime and clean-machine reproduction evidence. Do not infer approval from the local tests.
