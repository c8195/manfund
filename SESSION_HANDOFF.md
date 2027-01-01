# MAN-FUND — Active Session Handoff

Finalized UTC: 2026-12-31T13:15:00Z.

- Active ticket: **Phase 1 (`R00`–`R08`) + Phase 2 (6 bespoke Cinema Atelier routes) + Phase 3 (`R09`–`R11` live verification, 2 minor UI polish fixes, independent review fix pass, full regression sweep)** — **PASS (all local/disposable gates)**. Schema remains **v73 / 389 `SECURITY DEFINER` declarations**; **real-user pilot remains on HOLD** pending the 11 pre-existing `BLOCKED` rows (`AT-B08`, `AT-B09`, `AT-MF-052`, `AT-MF-121`, `AT-MF-122`, `AT-MF-166`, `AT-B05-PROVIDER-SWITCH-LIVE`, `AT-B05-REVIEWER-MANUAL`, `AT-SV0065-PHYSICAL-SEB`, `AT-RF0066-LIVE-STAGING-EMAIL`, `AT-ROUND2-PHYSICAL-SEB`) plus offline uncached Docker images (`node:26.15.1-alpine`, `caddy:2-alpine`) and `k6` CLI.
- Live stack: `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` NOT touched (`data\PG_VERSION` mtime `2026-12-20T13:27:38Z`). Zero leftover Phase 3 temp servers or PG19 clusters.
- Saved local DB backup: `C:\Users\Admin\AppData\Local\MAN-FUND\local-db.backup-pre-seed-20261229-131459` (`2646` files).
- Git revision: `24adcbe` plus preserved dirty working tree. Phase 3 (+ review fix pass) touched files: `apps/web/app/design-system.css`, `apps/web/app/search/page.tsx`, `apps/web/app/onboarding/page.tsx`, `apps/web/app/prodops/page.tsx`, `apps/web/components/app-shell.tsx` (plus ledgers `TESTS.csv`, `DEVELOPER_NOTES.md`, `SESSION_HANDOFF.md`). Preserved: `db/staging/baseline-v66.sql` (`9DBCF3B8`), `0066`=`2D814078`, `0070`=`D90A23E0`, `0071`=`C232F7B5`, `0072`=`33D8899C`, `0073`=`92013803`; `packages/credits/credits-http.mjs:43` trailing space = `True`.
- Change state: **73 migrations (`0001`–`0073`), 389 `SECURITY DEFINER` declarations**; OpenAPI parity `526+8=534`, contracts `534` paths / `569` ops / `22` sandbox-gated / `375` missing `operationId`s / `114` legacy empty responses / `1` deliberate non-2xx exception; drift `0`; `312` SBOM components (`0` secret findings).
- Tracker & Test Counts:
  - `TESTS.csv`: `AT-PHASE3-R09-R11-LIVE-QA` (**PASS**, updated with review pass evidence) — `448` rows (`299 PASS`, `138 NOT RUN`, `11 BLOCKED`).
  - `FEATURE_TRACKER.csv`: unchanged (`209` rows: `172 REVIEW`, `20 DEFERRED`, `17 BLOCKED`; `MF-052`, `MF-121`, `MF-122`, `MF-166`, `B06`, `B08`, `B09` remain `BLOCKED`; H8/H9 untouched).

## Observed Verification — Phase 3 + Independent Review Pass (2026-12-31, pinned Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`)

- UI polish & review fixes:
  - `.mf-atelier-avatar-tile[data-script="indic"]`: fixed undefined `var(--mf-font-sans)` -> `var(--mf-font)`, `letter-spacing: 0`, `font-size: 0.68rem`, `line-height: 1.25`, `padding: 0.1rem` (`0.86rem` for `lg`); live 4-script check (`శ్రీఅ`, `ஸ்க்`, `श्रीक्ष`, `ശ്രീകൃ`) all `48×48px` (`scrollW=46/clientW=46`, `scrollH=46/clientH=46`, `0` clipping).
  - Mobile header & drawer `<= 440px`: `<ThemeToggle compact />` and `#mf-lang` consolidated into drawer (`#mf-lang-drawer`) via `.mf-hide-xs`; header `MAN-FUND`=`110×44px`, `Open menu`=`44×44px`, drawer `Close menu`=`44×44px`, `#mf-lang-drawer`=`82×44px`, `ThemeToggle`=`92×44px`; live Telugu switch verified with `0px` horizontal overflow down to `320px`.
  - `/prodops` (`R05`): synced `autoKeyRef.current = autoKey` in render, captured `submittedText` before `await apiPost`, and re-checked `autoKeyRef`/`saveSeq` after `await qc.invalidateQueries(...)`.
  - `/search` (`R09`): separated offline network failure, `503`/`502`/`504`/`SERVICE_UNAVAILABLE`, and `403`/`401` denied messages (verified distinct live).
- Static / Contracts / Unit / Build:
  - `check-migrations` (`73`/`389`), `check-openapi-contracts` (`534`/`569`/`22`, `375` opIds / `114` empty), `check-proxy-openapi-parity` (`526+8=534`), `check-openapi-drift` (`0`), `security-scan` (`0`/`312` SBOM), `08-probes.mjs` (throws `ROUTER_ADAPTER_REQUIRED`, exit `1`).
  - `pnpm typecheck` (`4/4` + `health-client`) PASS; `pnpm lint` PASS; clean `apps/web/.next` `pnpm build` (`4/4` + `50/50` routes) PASS; `pnpm test` (`740/740` PASS, `0` fail, `0` skip, `23.3s`).
- Live disposable PG19 + real API + real Next.js Playwright QA:
  - `db/t01-t14-journeys.integration.mjs` **15/15 PASS** (`60.5s`; `mf_probe` `v73`; `T13 LOCAL_SMOKE_ONLY` `rows=4->40` `10x` `errors=0` `queueDepth=0`).
  - `review_live_runner.mjs` **PASS** (`146.9s`; `R01` `/signup`, `R05` `/prodops` Cases A–E, `R09` `/applications` incl. unsent draft restored on reload + `/search` 4 Indic scripts & distinct `503`/`403`/`offline` alerts, `R11` `/vault` owner/non-owner/SEB/4 tabs, `320px` drawer + Telugu switch, `8` routes × `2` themes × `5` viewports = `80` views, `0` overflow / `0` CSP / `0` page errors, keyboard `Tab` focus `solid 3px`, `prefers-reduced-motion: reduce` verified).
  - Prior Phase 3 PG19 runs (not re-run after CSS/TSX-only review edits): `db/studio-vault-browser.integration.mjs` **1/1 PASS** (`39.64s`), `db/phase123-completion.integration.mjs` **1/1 PASS** (`49.96s`), `db/j28-vault-queries-retries.integration.mjs` **1/1 PASS** (`40.16s`), `onboarding_14_runner.mjs` **PASS** (`14/14` `data-testid`s live).

## Remaining open items & guardrails (honest pilot HOLD)

- **BLOCKED / NOT RUN**: physical Windows SEB client & phone matrix (`AT-ROUND2-PHYSICAL-SEB`, `AT-SV0065-PHYSICAL-SEB`); live OIDC provider switching (`AT-B05-PROVIDER-SWITCH-LIVE`); manual reviewer check (`AT-B05-REVIEWER-MANUAL`); live SMS/SMTP/email/push (`MF-052`, `MF-166`, `AT-RF0066-LIVE-STAGING-EMAIL`); pilot enrollment (`AT-B08`, `AT-B09`); offline `docker-compose.staging.yml` build (`node:26.15.1-alpine`, `caddy:2-alpine` uncached); live `k6` CLI multi-host run (`k6` not installed); remaining OpenAPI debt (`375` missing `operationId`s, `114` legacy empty responses).
- `ADR-012`, `ADR-019`, `ADR-020`, `federation_gate`, `MF-069`–`MF-077`/`MF-099`, `B09` live enrollment, `mf_sandbox`, `MF-052`, and `MF-166` remain strictly disabled/closed/blocked/isolated.
- Note: updated `walkthrough.md` written to artifact dir `C:\Users\Admin\.gemini\antigravity\brain\7f71b25f-0028-40ea-9bbe-1e09fae4bc69\walkthrough.md` (and check whether `1167de71-.../walkthrough.md` could be overwritten directly).

## Next safe action

1. Obtain physical Windows SEB/phone device verification (`AT-ROUND2-PHYSICAL-SEB`, `AT-SV0065-PHYSICAL-SEB`), pull uncached Docker images / install `k6` if approved, and wire live OIDC/SMS/SMTP credentials only when explicitly authorized.
2. Do NOT lift the real-user pilot HOLD until the `11` `BLOCKED` acceptance gates pass with real evidence.
