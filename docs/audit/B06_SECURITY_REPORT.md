# Security review and open boundaries

Use [ASVS mapping](../security/asvs-threat-model.md) and [defect register](DEFECT_REGISTER.md). The repository checker validates a small control matrix. It is not ASVS certification.

* OIDC malformed claims, code transaction continuity, origin checks, step-up and stale assertions have focused coverage. Real Google brokering, recovery, lost devices and remote logout have no live evidence.
* RLS plus service checks protect application parties. The restricted database role previously could update another participant's fields. New transition checks fail with 42501. SQL context is supplied by the trusted adapter. Direct read access, context forgery resistance and all privileged function bodies have not been independently certified.
* The schema audit checks search_path and PUBLIC execution for SECURITY DEFINER functions. This does not prove those functions enforce every business permission. B05 revoked assertion and stale version tests remain relevant.
* Identity eligibility uses non-revoked, unexpired reviewed personal badges with a source, or a verified credential that establishes identity. Self-reported credentials are restricted. No real ID or selfie collected. Project-specific task scores cannot establish reusable qualifications. Review provenance of historical records before enabling shared use.
* Vault status gates grant insertion and suspension revokes access. No confidentiality claim for screenshots or confidential script delivery. Reviewed title/metadata isolation tests remain open. Synthetic policy inputs are unsuitable as production storage assurance.
* CSRF denial, URL allowlists, parameterized SQL, private upload and processor tests provide partial coverage. Full CORS/SSRF, injection, rate-limit, log retention, key rotation, backup restore, dependency advisories and production TLS/storage review remain required. Inventory and SBOM checks alone do not establish those controls. No destructive recovery performed.
