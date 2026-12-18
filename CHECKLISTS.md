# Review templates
## Architecture decision record
- ADR-ID
- Title
- Status proposed/accepted/superseded
- Context
- Options
- Evidence URLs/dated checks
- Decision
- Security/privacy impact
- Cost
- Reversal trigger
- Reviewer/date.

## Reusable component approval
- Requirement
- Repo/version/commit
- SPDX per subtree
- Copyright notice
- Security advisories
- Recent release/maintenance
- API/export
- Resource footprint
- SBOM
- License counsel outcome
- Spike evidence
- Accept/reject
- Reviewer.

## API endpoint specification
- Requirement ID
- Method/path
- Purpose
- OAuth scopes
- Context ABAC
- Input/output JSON schema
- Error cases
- Visibility
- Rate limit
- Idempotency
- DB transactions
- Audit event
- OpenAPI diff
- Negative auth tests
- Owner.

## Migration checklist
- Schema ID
- Additive change
- Constraints/indexes
- FK/delete semantics
- Existing data backfill
- Test on synthetic representative DB
- lock/downtime estimate
- rollback/forward fix
- API compatibility
- Backup restore point
- human approval.

## Pull request checklist
- Requirement IDs
- Scope/diff
- ADR/license
- Tests commands/results
- Contract diff
- Migration
- Privacy/security
- Accessibility/i18n
- Observability
- Rollback
- Reviewer
- No skipped gates.

## Security review
- Threat
- Assets/trust boundary
- Attack scenario
- Required control
- OWASP ASVS reference
- Automated/manual test ID
- Residual risk
- Severity
- Sign-off.

## Release checklist
- Tag/commit
- Flags
- Database migration and backup
- Dependency scan
- Contract/E2E/security smoke
- Mobile/web version parity
- quota headroom
- monitoring/alerts
- incident owner
- rollback test
- approved cohort
- release owner.

## Incident record
- Incident ID
- Detected UTC
- Severity
- Affected scope
- Containment
- Evidence retention
- Privacy review
- User/regulator notification counsel decision
- Restoration evidence
- Root cause
- Preventive test
- Owners.

## Bug report
- Bug ID
- Related MF-ID
- Version/env/device
- Expected vs actual
- Safe reproduction
- Sanitized logs and trace
- Severity
- Data/privacy exposure
- Regression test
- Fix and reviewer.

## Test case
- Test ID
- MF-ID
- Level
- Preconditions synthetic fixture
- Steps
- Expected policy/state
- Actual
- Command/version
- PASS/FAIL/NOT RUN
- Artifact
- Reviewer.

## Milestone sign-off
- Milestone
- Intended scope
- Excluded/deferred
- Feature and API contract IDs
- Tests and evidence
- Open P0/P1 defects
- Risk assessment
- Restore/rollback evidence
- Demo walkthrough
- Human approvals
- GO/NO-GO.