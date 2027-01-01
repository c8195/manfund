# MAN-FUND — Start Here Guide (Next Session Kit)

You don't need to be confused — **only ONE file needs to be pasted into your new chat.** Everything else is supporting reference.

---

## 1. What Each File in This Zip Actually Is

| File | Do you paste it? | What it is for |
| --- | --- | --- |
| **`START_HERE_GUIDE.md`** | No (read first) | This plain-English guide explaining what to do next. |
| **`new_session_prompt.md`** | **YES — copy & paste this into the new chat** | Your ready-to-run starter prompt for the new Antigravity session. |
| **`implementation_plan.md`** | Reference (keep handy) | Full technical blueprint (`60 KB`): exact comparison of `C:\manfund` vs `C:\manfund\reference\`, license obligations, Phase 0 (`0042`), Waves `S1`–`S5`, Flutter Android (Phase 2), and Web frontend (Phase 3). |
| **`goal.md`** | Reference (optional `/goal` spec) | Formal goal checklist, acceptance criteria, and safety boundaries. |
| **`teamwork_prompt_709da005-45e6-4c36-bb42-09c04da93f6c.md`** | **No (archive only)** | The internal draft prompt that *generated* the plan in this chat. You do **not** need to use it again. |

---

## 2. Exact Steps to Start Right Now (3 Minutes)

### Step 1 — Keep the zip contents somewhere easy
Extract this zip (for example into `C:\Users\Admin\Downloads\manfund_next_session_kit\` or `C:\manfund\docs\superset-plan\`) so the new session can read `implementation_plan.md` and `goal.md` directly by path if needed.

> **Important:** Your repo at `C:\manfund` is completely clean and untouched at commit **`24adcbe`**, and your saved local DB at `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` is preserved.

### Step 2 — Open a brand-new Antigravity chat in `C:\manfund`
1. Make sure the workspace is **`c:\manfund`**.
2. Open **`new_session_prompt.md`**.
3. Copy **everything** inside it and paste it as your first message in the new chat.
   - *(Tip: if you want the agent to run autonomously without stopping early, type `/goal` right before pasting it, or ask it to stop after Phase 0 for your review first.)*

### Step 3 — Let it execute one phase at a time (safest order)
The plan breaks everything into clean, reversible checkpoints so nothing breaks:

1. **Phase 0 (Migration `0042`) — Cleanup & Sync First:**
   - Reconcile the `66` `Later` rows in `FEATURE_TRACKER.csv` that lack `migration`/`api`/`last_commit`/`evidence`.
   - Record missing `REUSE.csv` entries for `forem-main`, `mattermost-master`, and `social-app-main`.
   - Update stale `SESSION_HANDOFF.md` (`0036`/`5577fef` → `0041`/`24adcbe`+).
   - Extend `test:integration` beyond `b09-pilot.integration.mjs` to include `L1`–`L5` and run the `28` `NOT RUN` B07/B08 checks.
2. **Phase 1 — Backend Superset Waves (`S1` → `S5`, Migrations `0043`–`0055`+):**
   - Consolidates all `reference/` capabilities into your existing **TypeScript/Node + PostgreSQL 19** stack (no Go/Ruby/Rails microservices to babysit).
   - Keeps the **minimal existing web frontend** working during backend completion.
   - **Never** copies proprietary `mattermost-master/server/enterprise/` code (uses clean-room TS/PG equivalents instead).
3. **Phase 2 — Flutter Android App:**
   - Separate phase built on top of the finished, OpenAPI-contracted, hardened backend.
4. **Phase 3 — Production Web Frontend:**
   - Full web UI rebuild consuming the exact same hardened APIs.

---

## 3. Rules to Always Keep Enabled (Do Not Turn Off)

- **Financial / Escrow / Payments / Investment (`ADR-012`):** Stay **disabled** (non-executable interface placeholders only) until separately licensed and approved.
- **Biometrics (`ADR-019`):** No selfie/fingerprint attendance collection.
- **Live `B09` Pilot Enrollment:** Stays **CLOSED** until external providers, legal review, and 2 named `MF-182` approvals are complete.
- **External Catalog Licenses (`MF-069`–`MF-077`, `MF-099`):** Stay **`enabled = false`** until commercial licenses exist.
- **License Warning (AGPL-3.0):** `forem-main`, `mastodon-main`, and `mattermost-master/server/` are **AGPL-3.0**. If you copy code directly from them and deploy publicly over a network, AGPL §13 requires disclosing your source code to users. Review the license table inside `implementation_plan.md` before choosing direct copy vs. clean-room adaptation.
- **Never commit secrets** (`.env.local`, OAuth JSONs, real IDs, or private evidence).

---

## 4. Quick Decision Checklist Before You Run Wave `S1`

Ask yourself just two things before pasting into the new session:
- [ ] **Do you want strict AGPL avoidance (clean-room TS/PG rewrite inspired by `reference/`) OR direct porting (accepting AGPL §13 disclosure obligations)?** Tell the new session your preference in 1 line if you want clean-room instead of direct copy.
- [ ] **Do you want Phase 0 + S1 checkpointed and reviewed before continuing, OR full autonomous run?** Mention `"Stop after Phase 0 for review"` if you want to double-check the first checkpoint.

---

## 5. How to Run the Current App Anytime (Optional)

In Windows PowerShell (`C:\manfund`):

```powershell
Set-Location C:\manfund
$env:Path = "C:\ProgramData\nvm\v26.15.1;$env:Path"
$env:PG_BIN = 'C:\Program Files\PostgreSQL\19\bin'
$env:STUDIO_PYTHON = 'C:\Users\Admin\AppData\Local\Programs\Python\Python314\python.exe'
$env:WEB_PORT = '3000'
node --env-file-if-exists=.env.local tools/local.mjs
```

- **App:** `http://127.0.0.1:3000`
- **Keycloak Admin:** `http://127.0.0.1:18080/admin` *(credentials in untracked `.env.local`)*
- **Mailpit Inbox:** `http://127.0.0.1:8025`
- **Renew `local-reviewer` 8h grant (stop app first):** `.\tools\setup-local-reviewer.ps1` *(add `-ResetPassword` if needed)*
