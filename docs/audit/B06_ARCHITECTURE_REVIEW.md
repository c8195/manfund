# Architecture and recovery

Keep Next.js, Nest, PostgreSQL and the local Keycloak realm. The [inventory](B06_SYSTEM_INVENTORY.md) indexes source locations. [Schema diagram](B06_ER_DIAGRAM.mmd) comes from PostgreSQL catalogs via node tools/audit-schema.mjs. The application evidence ID is polymorphic and has no FK. Single-column uniqueness labels omit partial and composite rules. Validate indexes against DDL.

The browser owns unsent form values. The URL selects a view. XState and route helpers gate navigation. TanStack Query isolates account cache, but pages also keep local lists and must reload after writes. Remount the application screen on party or application change to avoid carrying notes and drafts across people. PostgreSQL owns identity bindings, progress, submissions, versions and access. The API must recheck them regardless of UI state. Keycloak owns password and authenticator challenges. See [authentication](B06_AUTH_MFA_REVIEW.md).

Nest dispatches to scoped adapters through the same-origin BFF. Hiring writes run in a transaction with an actor, RLS checks and bounded SQL timeout. The inbox is synchronous inside that transaction. A failed insert can roll back a business operation. No independent mail outbox guarantee. Worker processing covers uploads, not universal delivery. The application must never treat a file digest as encryption or expose a confidential original.

## Failure handling

Validation 400, session 401, permission 403, missing 404 and version or duplicate 409 need distinct actions. Retain recoverable edits, refresh after conflicts and reauthorize before a write. Offline or unavailable dependencies must not silently grant access. Use the same request ID for the same message while the page remains mounted. No automatic mutation replay. Inspect provider failure and correlation IDs without logging tokens. Rate limit, timeout, competing tabs, poison-message recovery, stale caches, partial delivery and outage drills remain open. See [test matrix](B06_TEST_MATRIX.md).

## Future extensions, disabled

Search and recommendation would need authorized public opportunity and portfolio projections, opt-out and relevance evaluation. Portfolio assistance needs creator approval. Private document summaries and knowledge retrieval would require project-scoped retrieval with deletion and citation checks. Scheduling assistance needs minimal availability and confirmation. Administrative drafts require human approval. Keep each provider behind a separate disabled flag, cost limit, redaction and retention rules, and evaluate accuracy, permission isolation and bias before enabling anything. No model, new service or automated hiring decision introduced.
