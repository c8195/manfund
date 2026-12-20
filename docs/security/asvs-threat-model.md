# OWASP ASVS Threat Model & Control Matrix (`MF-169`)

**Scope:** Local hiring baseline from account recovery through document preview.
**Retention separation:** Synthetic test artifacts, access logs, and incident records are stored under distinct retention rules (never mixed in general tables).

| Control ID | ASVS Ref | Trust Boundary | Abuse Case | Owner | Test ID | Outcome | Exception Expiry | Residual Risk |
|---|---|---|---|---|---|---|---|---|
| ASVS-V2-01 | V2.5 / V2.1 | Browser → Auth / Recovery | Account recovery bypass or stale session replay | Engineering | AT-MF-006 | PASS_LOCAL | N/A | B03/B05 local auth, HttpOnly rotation, XState v5 gates, and revoked-MFA checks (0020) verified locally; live OIDC/SMS/SMTP NOT RUN |
| ASVS-V3-01 | V3.4 / V13.2 | Browser → API (CSRF/CORS) | Cross-origin state-changing request with valid cookie | Trust lead | AT-MF-017 | PASS_LOCAL | N/A | Middleware wiring deferred to first authenticated route (B03) |
| ASVS-V4-01 | V4.1 / V4.2 | API → Multi-tenant Resource | Horizontal/vertical IDOR swapping tenant, project, or object ID | Release owner | AT-MF-177 | PASS_LOCAL | N/A | Real DB RLS enforcement continues in B03–B07 |
| ASVS-V4-02 | V4.1 | API → Feature Flags | Enabling flag bypasses authorization | API maintainer | AT-MF-168 | PASS_LOCAL | N/A | Local policy helper verified; route enforcement tested per feature |
| ASVS-V6-01 | V6.2 | Application → Storage / Backup | Wrong key or rotated key exposes plaintext or breaks restore | Media security | AT-MF-127 | PASS_LOCAL | N/A | Local AES-256-GCM key ring verified; external KMS deferred to live gate |
| ASVS-V7-01 | V7.1 / V7.2 | API / Worker → Logs & Errors | Secrets, tokens, or stack traces leak into logs or problem JSON | Release lead | AT-MF-173 | PASS_LOCAL | N/A | Recursive redaction & problem-details verified locally |
| ASVS-V7-02 | V7.3 | Runtime Role → Audit Store | Privileged actor alters or erases audit history | API maintainer | AT-MF-164 | PASS_LOCAL | N/A | PostgreSQL trigger + revoked UPDATE/DELETE verified in disposable PG |
| ASVS-V8-01 | V8.3 | Forms → Analytics | Personal email or project title leaks into analytics events | API maintainer | AT-MF-165 | PASS_LOCAL | N/A | Strict allowlist + HMAC pseudonymous keys verified |
| ASVS-V10-01 | V14.2 | Repo / Lockfile → Build | Vulnerable dependency or secret committed to repo | Release lead | AT-MF-170 | PASS_LOCAL | N/A | `pnpm audit` 0 advisories; `pg` `CVE-2026-142201` tracked/mitigated |
| ASVS-V13-01 | V13.1 | API → Concurrency / Outbox | Duplicate offer replay or stale write overwrite | API maintainer | AT-MF-161 | PASS_LOCAL | N/A | Idempotency key + optimistic version + outbox lease verified |
| ASVS-V14-01 | V14.1 | Document Preview Boundary | Unauthorized preview or missing lockdown proof | Media security | AT-MF-129 | PENDING_B07 | N/A | Vault/preview not yet built; scheduled for B07 |
